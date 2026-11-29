// Captains and influence on the user's team in a live career (career wiring audit item 8; bible L2.1.1, L2.1.3,
// L2.2.1, L2.5.1). Until now the locker room had no captains, so the players-only meeting could never happen and
// the room's trust in the head coach was an unweighted mean.
//
// - Influence (L2.1.3) is computed each week for every rostered player from the people core's formula: D5
//   leadership (trait facet), performance percentile at his position on the team, seasons with the team, role,
//   mean tie, captaincy and the quarterback bonus.
// - Captains (L2.2.1) are elected once a season, at the first weekly pass of the season (season-long captains are
//   announced before the opener: research/nfl-captains-tally-2026-11-29.md). Every season-long team in the tally
//   that names a method names a player vote and none names a coach appointment, so the default method is the
//   vote; the head coach may then appoint or veto once a season and pays the bible's trust costs.
// - Ties (L2.1.1) are the initial ties of the roster (same room, former teammates from the world's past rosters,
//   same agent, same home region; fit 0 because X7.2.1 fit is not kept for world people). Weekly drift is not
//   kept in the world yet.
//
// Who is a starter and who stands for which seat (sourced, research/captain-roles-sources-2026-11-29.md):
// - Role: a player is a starter when his skill (mean true attribute) ranks inside his position's count in the
//   lineups teams play most: 11 personnel on offense (one RB, one TE, three WR: 0.6173 of pro snaps 2022-2024,
//   F-personnel-0001, Verified) and nickel on defense (five defensive backs: 0.6431 of snaps, F-personnel-0005,
//   Verified), whose standard form is four down linemen and two linebackers (4-2-5: Wikipedia "Nickel defense",
//   Wikipedia "Nickelback", Bleacher Report "The Nickel Front"). So one QB, one RB, three WR, one TE, two T, two
//   G, one C, two DE, two DT, two LB, three CB, two S, one K, one P, one LS; rotation for the next as many;
//   reserve otherwise.
// - Captain seat: specialists (K, P, LS) and non-starters at the coverage positions (RB, WR, TE, LB, CB, S)
//   stand for the special-teams seats; everyone else for his side. Of the 20 special-teams captains the tally
//   gives a unit and position for (Minnesota's four D/ST captains left out), 15 are specialists (5 K, 7 LS, 3 P)
//   and 5 are coverage players (2 LB, 2 S, 1 WR), none a lineman or quarterback; the one whose games started
//   are known (Franklin, CAR) started none.
// - Voters: the whole roster votes for every seat (MA-97, career locker-room leaders.ts).
// What this file still decides itself (ASSUMPTION, A5.2.1): a person with no leadership facet reads the facet
// middle (50).
import { lockerRoom as locker } from '@gm/career';
import { relationships } from '@gm/people';
import type { loop } from '@gm/world';

type LiveWorld = loop.LiveWorld;

/** Position code to its practice slot (the same table the practice desk uses). */
export const SLOT_OF_POSITION: Readonly<Record<string, string>> = {
  QB: 'QB', RB: 'RB', FB: 'RB', HB: 'RB', WR: 'WR', TE: 'TE', T: 'T', OT: 'T', LT: 'T', RT: 'T', G: 'G', OG: 'G', LG: 'G', RG: 'G', C: 'C',
  DE: 'DE', EDGE: 'DE', DT: 'DT', NT: 'DT', ILB: 'LB', MLB: 'LB', OLB: 'LB', LB: 'LB', CB: 'CB', NB: 'CB', FS: 'S', SS: 'S', S: 'S',
  K: 'K', P: 'P', LS: 'LS',
};

/** Starters per slot: the 11 personnel offense and the 4-2-5 nickel defense (sourced, see the header). */
const STARTERS: Readonly<Record<string, number>> = { QB: 1, RB: 1, WR: 3, TE: 1, T: 2, G: 2, C: 1, DE: 2, DT: 2, LB: 2, CB: 3, S: 2, K: 1, P: 1, LS: 1 };
const OFFENSE = new Set(['QB', 'RB', 'WR', 'TE', 'T', 'G', 'C']);
const SPECIALISTS = new Set(['K', 'P', 'LS']);
const ST_CORE = new Set(['RB', 'WR', 'TE', 'LB', 'CB', 'S']);
/** X1.1.1 facet middle. */
const FACET_MIDDLE = 50;

export type Role = 'starter' | 'rotation' | 'reserve';

export interface PlayerStanding {
  readonly id: number;
  readonly slot: string;
  readonly unit: locker.Unit;
  readonly role: Role;
  readonly influence: number;
  readonly seasonsWithTeam: number;
}

export interface CaptainsRecord {
  readonly season: number;
  readonly method: locker.CaptainMethod;
  readonly ids: readonly number[];
  /** Votes each player got, [id, votes], highest first. */
  readonly votes: readonly (readonly [number, number])[];
  /** True once the head coach has appointed or vetoed this season (one change a season). */
  readonly changed: boolean;
}

const skillOf = (world: LiveWorld, id: number): number => {
  const a = world.people.get(id)?.playing?.attributes;
  if (!a) return 0;
  const v = Object.values(a);
  return v.length === 0 ? 0 : v.reduce((s, x) => s + x, 0) / v.length;
};

/** Consecutive seasons on this team's roster before the current one (world past rosters, X10.4.2). */
function seasonsWithTeam(world: LiveWorld, teamId: number, id: number): number {
  let n = 0;
  for (let y = world.date.seasonYear - 1; ; y--) {
    const r = world.rosterSeasons.get(`${y}:${teamId}`);
    if (!r || !r.includes(id)) return n;
    n++;
  }
}

/** Each player's past `season:team` stints on other teams, for the former-teammates tie. */
function pastStints(world: LiveWorld, teamId: number, ids: ReadonlySet<number>): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  for (const [key, roster] of world.rosterSeasons) {
    if (key.endsWith(`:${teamId}`)) continue;
    for (const id of roster) if (ids.has(id)) { let s = out.get(id); if (!s) out.set(id, (s = new Set())); s.add(key); }
  }
  return out;
}

/** The roster's initial tie graph (L2.1.1). */
export function rosterTies(world: LiveWorld, teamId: number): relationships.TieGraph {
  const ids = [...(world.rosters.get(teamId) ?? [])].sort((a, b) => a - b);
  const stints = pastStints(world, teamId, new Set(ids));
  const players: relationships.LockerPlayer[] = ids.map((id) => {
    const p = world.people.get(id);
    const slot = SLOT_OF_POSITION[p?.playing?.position ?? ''] ?? 'other';
    return { id, room: SPECIALISTS.has(slot) ? 'specialists' : slot, classYear: null, pastTeams: [], agentId: p?.agentId ?? null, homeRegion: p?.life?.homeRegion ?? null };
  });
  const shared = (x: number, y: number): boolean => {
    const a = stints.get(x); const b = stints.get(y);
    if (!a || !b) return false;
    for (const k of a) if (b.has(k)) return true;
    return false;
  };
  return relationships.buildGraph(players, () => 0, shared);
}

/** Every rostered player's slot, unit, role and influence this week (L2.1.3). */
export function standings(world: LiveWorld, teamId: number, ties: relationships.TieGraph, captains: readonly number[]): PlayerStanding[] {
  const ids = [...(world.rosters.get(teamId) ?? [])].sort((a, b) => a - b);
  const bySlot = new Map<string, number[]>();
  for (const id of ids) {
    const slot = SLOT_OF_POSITION[world.people.get(id)?.playing?.position ?? ''];
    if (slot === undefined) continue;
    let l = bySlot.get(slot); if (!l) bySlot.set(slot, (l = [])); l.push(id);
  }
  const role = new Map<number, Role>(); const pct = new Map<number, number>(); const slotOf = new Map<number, string>();
  for (const [slot, list] of bySlot) {
    const ranked = [...list].sort((a, b) => skillOf(world, b) - skillOf(world, a) || a - b);
    const n = STARTERS[slot] ?? 0;
    ranked.forEach((id, i) => {
      slotOf.set(id, slot);
      role.set(id, i < n ? 'starter' : i < 2 * n ? 'rotation' : 'reserve');
      pct.set(id, ranked.length === 1 ? 100 : (100 * (ranked.length - 1 - i)) / (ranked.length - 1));
    });
  }
  const capt = new Set(captains);
  const out: PlayerStanding[] = [];
  for (const id of ids) {
    const slot = slotOf.get(id);
    if (slot === undefined) continue;
    const p = world.people.get(id)!;
    const r = role.get(id)!;
    const unit: locker.Unit = SPECIALISTS.has(slot) || (r !== 'starter' && ST_CORE.has(slot)) ? 'special_teams' : OFFENSE.has(slot) ? 'offense' : 'defense';
    const tenure = seasonsWithTeam(world, teamId, id);
    const inf = relationships.influence({
      leadership: p.traitBlock.facets['leadership'] ?? FACET_MIDDLE,
      performancePercentile: pct.get(id)!, seasonsWithTeam: tenure, role: r,
      meanTie: ties.meanTie(id, ids), captain: capt.has(id), quarterback: slot === 'QB', injuredLongTermStarter: false,
    });
    out.push({ id, slot, unit, role: r, influence: inf, seasonsWithTeam: tenure });
  }
  return out;
}

/** The season's vote (L2.2.1) over the roster, with the real seat split (`defaultSeats`). */
export function electCaptains(world: LiveWorld, teamId: number, trustOf: (id: number) => number): CaptainsRecord {
  const ties = rosterTies(world, teamId);
  const st = standings(world, teamId, ties, []);
  const cands: locker.CaptainCandidate[] = st.map((p) => ({ id: p.id, unit: p.unit, influence: p.influence, trustInCoach: trustOf(p.id) }));
  const { winners, votes } = locker.captainVote(cands, ties, locker.defaultSeats());
  const tally = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return { season: world.date.seasonYear, method: 'vote', ids: winners, votes: tally, changed: false };
}
