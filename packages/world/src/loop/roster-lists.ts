// Which roster list each player of a club sits on (C5.1.1 table, T5.1.2): active, practice squad or a reserve
// list. `world.rosters` keeps every player a club holds; this store, in `systemState`, keeps the list of each one
// who is NOT on the active list. A player it does not name is active, so a world that never filed a roster move
// (every history run, every save written before it) reads exactly as before and hashes the same.
//
// RL-01 Only the roster engine's moves (the user's roster moves screen, app-services league-rosters) put players on
//       other lists; the world's own turnover signs, cuts and trades active players only.
// RL-02 A new league year (C5.1.1, F-league-0042: the league year starts in March) clears the practice squads and
//       the injury and non-football lists back to the club's offseason roster, as the roster engine's
//       `new_league_year` does; the suspended and medically retired lists carry over. ASSUMPTION (no source yet): a
//       practice squad player stays with his club on a reserve/future contract instead of leaving as a free agent
//       (many do; the world has no futures signing yet).
import type { LiveWorld } from './types.ts';

export const ROSTER_LISTS_KEY = 'rosterLists';
export const ACTIVE_LIST = 'active';
/** Lists a new league year keeps (RL-02). */
const CARRIED_OVER = new Set(['reserve_suspended', 'medical_retired']);

/** Team id to (person id to list), only players off the active list. Plain data, keys sorted on write. */
export interface RosterListsState {
  readonly v: 1;
  readonly teams: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

function stateOf(world: LiveWorld): RosterListsState | undefined {
  // `?.`: stub worlds of screen tests carry no system state.
  return world.systemState?.get(ROSTER_LISTS_KEY) as RosterListsState | undefined;
}

function put(world: LiveWorld, teams: Record<string, Record<string, string>>): void {
  const sorted: Record<string, Record<string, string>> = {};
  for (const t of Object.keys(teams).sort((a, b) => Number(a) - Number(b))) {
    const m = teams[t]!;
    const ids = Object.keys(m).sort((a, b) => Number(a) - Number(b));
    if (ids.length === 0) continue;
    sorted[t] = Object.fromEntries(ids.map((id) => [id, m[id]!]));
  }
  if (Object.keys(sorted).length === 0) world.systemState.delete(ROSTER_LISTS_KEY);
  else world.systemState.set(ROSTER_LISTS_KEY, { v: 1, teams: sorted } satisfies RosterListsState);
}

/** The list a club's player sits on: `active` unless the store names another, and only while he is on the club. */
export function rosterListOf(world: LiveWorld, teamId: number, personId: number): string {
  const l = stateOf(world)?.teams[String(teamId)]?.[String(personId)];
  return l !== undefined && (world.rosters.get(teamId) ?? []).includes(personId) ? l : ACTIVE_LIST;
}

/** Every player of a club with his list, in roster order. */
export function rosterWithLists(world: LiveWorld, teamId: number): { personId: number; list: string }[] {
  const m = stateOf(world)?.teams[String(teamId)] ?? {};
  return (world.rosters.get(teamId) ?? []).map((personId) => ({ personId, list: m[String(personId)] ?? ACTIVE_LIST }));
}

/** The club's players on the active list (the roster limit counts them; the game-day squad comes from them). */
export function activeRoster(world: LiveWorld, teamId: number): number[] {
  const m = stateOf(world)?.teams[String(teamId)];
  const ids = world.rosters.get(teamId) ?? [];
  return m ? ids.filter((id) => m[String(id)] === undefined) : [...ids];
}

/** Writes a club's whole roster with each player's list (the roster engine's write-back, RL-01). */
export function setTeamRoster(world: LiveWorld, teamId: number, entries: readonly { readonly personId: number; readonly list: string }[]): void {
  world.rosters.set(teamId, entries.map((e) => e.personId));
  const teams: Record<string, Record<string, string>> = {};
  for (const [t, m] of Object.entries(stateOf(world)?.teams ?? {})) teams[t] = { ...m };
  const own: Record<string, string> = {};
  for (const e of entries) if (e.list !== ACTIVE_LIST) own[String(e.personId)] = e.list;
  teams[String(teamId)] = own;
  put(world, teams);
}

/** RL-02: the new league year's lists. Practice squad and injury lists go back to the offseason roster; names no longer on the club drop. */
export function newLeagueYearLists(world: LiveWorld): void {
  const s = stateOf(world);
  if (!s) return;
  const teams: Record<string, Record<string, string>> = {};
  for (const [t, m] of Object.entries(s.teams)) {
    const on = new Set(world.rosters.get(Number(t)) ?? []);
    const kept: Record<string, string> = {};
    for (const [id, list] of Object.entries(m)) if (on.has(Number(id)) && CARRIED_OVER.has(list)) kept[id] = list;
    teams[t] = kept;
  }
  put(world, teams);
}
