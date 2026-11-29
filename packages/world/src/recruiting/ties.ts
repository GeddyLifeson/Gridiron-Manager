// A coach's ties to places for his recruiting area (fact F-recruiting-area-0007: areas are often assigned from a
// coach's existing ties, his hometown, the state where he played, or places he coached before). Read from what the
// world already keeps, no new state:
//
// - home: the person's `life.homeRegion`.
// - played: the region of every team whose season roster listed him (`rosterSeasons`).
// - coached: the region of every team whose season staff listed him, head coach or assistant (`staffSeasons`).
// - The career user's own past from before he entered the world (`user_background` events, PR 440): 'played' and
//   'worked' facts naming a world team count as played and coached. Read by type name, so a world without those
//   events gives none.
//
// Area pieces are state codes, while world places carry a broad region (`great_lakes`). A team's region here is
// the state of the reference location its place borrows its climate from (`climateId`, reference-locations.json
// `state`) when the caller passes that table, else its place's region. A person's home region counts only when it
// is a code the caller accepts (`isArea`), so a broad home region gives no tie rather than a wrong one.
import type { LiveWorld } from '../loop/types.ts';

export type TieKind = 'home' | 'played' | 'coached';
export interface TieRegion { readonly region: string; readonly kind: TieKind }

/** Event type `placeUser` logs for the user's background facts (world loop/events.ts in PR 440). */
const USER_BACKGROUND = 'user_background';

/** Region code of each team: the state of its place's reference location when known, else the place's region. */
export function teamRegions(world: LiveWorld, stateOfLocation?: ReadonlyMap<string, string>): ReadonlyMap<number, string> {
  const placeRegion = new Map(world.places.map((p) => [p.id, stateOfLocation?.get(p.climateId) ?? p.region]));
  const out = new Map<number, string>();
  for (const [teamId, placeId] of world.placeOfTeam) {
    const r = placeRegion.get(placeId);
    if (r) out.set(teamId, r);
  }
  return out;
}

/** Every region a person has a tie to and why, one row per region and kind, sorted by region then kind. */
export function tieRegions(
  world: LiveWorld, personId: number, regions: ReadonlyMap<number, string> = teamRegions(world), isArea: (region: string) => boolean = () => true,
): TieRegion[] {
  const seen = new Set<string>();
  const out: TieRegion[] = [];
  const add = (region: string | undefined, kind: TieKind): void => {
    if (!region || !isArea(region)) return;
    const k = `${region}|${kind}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ region, kind });
  };
  add(world.people.get(personId)?.life?.homeRegion || undefined, 'home');
  for (const s of world.staffSeasons) if (s.headCoachId === personId || s.staffIds.includes(personId)) add(regions.get(s.teamId), 'coached');
  for (const [key, roster] of world.rosterSeasons) {
    if (!roster.includes(personId)) continue;
    add(regions.get(Number(key.slice(key.indexOf(':') + 1))), 'played');
  }
  for (const e of world.log.ofType(USER_BACKGROUND)) {
    if (e.where.teamId === null || !e.actors.some((a) => a.personId === personId)) continue;
    const kind = String(e.payload.kind);
    if (kind === 'played') add(regions.get(e.where.teamId), 'played');
    else if (kind === 'worked') add(regions.get(e.where.teamId), 'coached');
  }
  const order: Record<TieKind, number> = { home: 0, played: 1, coached: 2 };
  return out.sort((a, b) => (a.region < b.region ? -1 : a.region > b.region ? 1 : order[a.kind] - order[b.kind]));
}
