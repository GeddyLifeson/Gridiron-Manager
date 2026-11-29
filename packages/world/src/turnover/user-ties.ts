// The user's ties from his own past (X10.4.2 background facts), read the same way the world reads anyone's.
//
// A brand-new coach has no seasons on a staff in the world, so the hiring views (coaches.ts `views`) gave him no
// ties and no referrals, and no panel ever shortlisted him (9 of 9 held chairs `not_shortlisted`, PR 427 probe).
// Real first coaching jobs come through the people a young coach played for and worked under (sources in
// facts/first-hire.json). His background facts are logged by `placeUser` as `user_background` events naming the
// team and season; this module turns those that fall inside the world's history into ties with the coaches who
// were on that staff that season, with the same rules the world uses for its own people:
//
// - 'played' on a team-season: like a waiting former player (D13.3.5 rule 4, coaches.ts formerPlayerTie): the head
//   coach `pipeline.playedUnderTiePerSeason` per season, his staff half of that. Window: `pipeline.waitSeasons` +
//   `coach.tieSeasons` seasons back, as for former players.
// - 'worked' (any seat on that staff: student or graduate assistant, quality control, position coach): like a
//   staff season (`coach.tiePerSeason` per season with everyone on that staff). Window: `coach.tieSeasons`.
//
// Ties are capped at 100 like every other tie. Facts before the world's first season, or naming no team, give none.
import { USER_BACKGROUND } from '../loop/events.ts';
import type { LiveWorld } from '../loop/types.ts';
import { param } from './params.ts';

/** Background kinds that make ties: a playing season on a team, or a season on its staff. */
export const BACKGROUND_PLAYED = 'played';
export const BACKGROUND_WORKED = 'worked';

const CACHE = new WeakMap<LiveWorld, { key: string; ties: ReadonlyMap<number, number> }>();

/** Ties 0..100 between the user and each coach he played for or worked with, from his logged background. Empty with no user. */
export function userTies(world: LiveWorld, lastSeason: number): ReadonlyMap<number, number> {
  const user = world.userPersonId;
  if (user === null) return new Map();
  const rows = world.log.ofType(USER_BACKGROUND).filter((e) => e.actors.some((a) => a.personId === user) && e.payload.in_world === true && e.where.teamId !== null);
  const key = `${user}:${lastSeason}:${rows.length}:${world.staffSeasons.length}`;
  const hit = CACHE.get(world);
  if (hit && hit.key === key) return hit.ties;
  const staffBy = new Map<string, { head: number | null; staff: readonly number[] }>();
  for (const s of world.staffSeasons) staffBy.set(`${s.seasonYear}:${s.teamId}`, { head: s.headCoachId, staff: s.staffIds });
  const ties = new Map<number, number>();
  const add = (id: number, pts: number): void => { if (id !== user) ties.set(id, Math.min(100, (ties.get(id) ?? 0) + pts)); };
  for (const e of rows) {
    const season = Number(e.payload.season);
    const kind = String(e.payload.kind);
    const st = staffBy.get(`${season}:${e.where.teamId}`);
    if (!st || season > lastSeason) continue;
    if (kind === BACKGROUND_PLAYED) {
      if (season <= lastSeason - (param('pipeline.waitSeasons') + param('coach.tieSeasons'))) continue;
      const per = param('pipeline.playedUnderTiePerSeason');
      if (st.head !== null) add(st.head, per);
      for (const id of st.staff) add(id, per / 2);
    } else if (kind === BACKGROUND_WORKED) {
      if (season <= lastSeason - param('coach.tieSeasons')) continue;
      for (const id of [st.head, ...st.staff]) if (id !== null) add(id, param('coach.tiePerSeason'));
    }
  }
  CACHE.set(world, { key, ties });
  return ties;
}

/**
 * The team-seasons he worked on a staff, from his logged background, that fall inside the world's history up to
 * `lastSeason` (any seat: student or graduate assistant, quality control, position coach). The hiring views count
 * these toward his public record exactly as a staff season counts for anyone else (coaches.ts `views().record`):
 * a season on a staff is a season served, whether the world played it before or after he was placed.
 */
export function userWorkedSeasons(world: LiveWorld, lastSeason: number): readonly { season: number; team: number }[] {
  const user = world.userPersonId;
  if (user === null) return [];
  const out: { season: number; team: number }[] = [];
  const seen = new Set<string>();
  for (const e of world.log.ofType(USER_BACKGROUND)) {
    if (!e.actors.some((a) => a.personId === user) || e.payload.in_world !== true || e.where.teamId === null) continue;
    if (String(e.payload.kind) !== BACKGROUND_WORKED) continue;
    const season = Number(e.payload.season);
    const key = `${season}:${e.where.teamId}`;
    if (season > lastSeason || seen.has(key)) continue;
    seen.add(key);
    out.push({ season, team: e.where.teamId });
  }
  return out.sort((a, b) => a.season - b.season || a.team - b.team);
}
