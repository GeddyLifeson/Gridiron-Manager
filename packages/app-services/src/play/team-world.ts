// The generated world as the seat sees it, for the team screens of the career root (handoff item 2c): the
// world's tables are laid out as the save tables the observer filter reads (P3.2), so every read model gets
// an ObservedWorld and never the world itself (G-27, K9.1.1). Only tables the live world holds today are
// laid out; a table with no live store yet (contracts, injuries, depth charts, staff views) is empty, and
// the screens show "not evaluated" or nothing for it, never a guess.
import { loop, turnover } from '@gm/world';
import type { JobRecord } from '@gm/schema';
import { ASSUMED_DEFAULT_SEAT_POLICY, ObservedWorld, tablesOf, type Observer } from '../observer/index.ts';

type LiveWorld = loop.LiveWorld;

/** The active list's key (C5.1.1): every world player the roster lists store names on no other list (world loop roster-lists). */
export const WORLD_ROSTER_LIST = 'active';
/** The active list as the offseason shows it: from the start of the league year to the cutdown it is the 90-man offseason roster (C5.1.1). */
export const OFFSEASON_ROSTER_LIST = 'offseason';

/**
 * Whether the pro offseason roster limit is in force: from the new league year (March 11 in 2026, F-league-0042)
 * to the roster cutdown (August 30 in 2026, F-league-0092) the limit is 90 (`roster.offseason_limit`,
 * F-league-0070), then the 53 and the practice squad. The world stands in that span at week 0, before its moves
 * step runs the market, the draft and the cut (the roster engine reads the same phase, league-rosters.ts LR-04).
 */
export function offseasonRosterPhase(w: Pick<LiveWorld, 'week'>, level: 'pro' | 'college'): boolean {
  return level === 'pro' && w.week === 0;
}

/** The key the active list carries on the roster screens: `offseason` in the pro offseason, else `active`. */
export function activeListKey(w: Pick<LiveWorld, 'week'>, level: 'pro' | 'college'): string {
  return offseasonRosterPhase(w, level) ? OFFSEASON_ROSTER_LIST : WORLD_ROSTER_LIST;
}

/** Whether a team plays at the pro level; a team in no competition (a test world, a folded club) is not. */
function proTeam(w: LiveWorld, teamId: number): boolean {
  try { return turnover.levelOfTeam(w, teamId) === 'pro'; } catch { return false; }
}

/**
 * The live world's tables as save rows. Rows are the world's own objects; nothing is copied or changed.
 * `people`, when given, limits the people table to those ids (a team's circle), so a screen of one team
 * does not filter every person the history made.
 */
export function liveWorldTables(w: LiveWorld, people?: ReadonlySet<number>): Record<string, readonly unknown[]> {
  const since = { seasonYear: w.date.seasonYear, dayIndex: w.date.dayIndex };
  const rosterSlots: unknown[] = [];
  for (const teamId of [...w.rosters.keys()].sort((a, b) => a - b)) {
    // Each player on his own list (LR-01); the active list reads as the offseason roster in the pro offseason.
    const active = activeListKey(w, proTeam(w, teamId) ? 'pro' : 'college');
    for (const e of loop.rosterWithLists(w, teamId)) {
      rosterSlots.push({ teamId, personId: e.personId, list: e.list === loop.ACTIVE_LIST ? active : e.list, jersey: null, gameDayStatus: 'not_applicable', since });
    }
  }
  return {
    world: [{ calendar: since, userPersonId: w.userPersonId }],
    competitions: w.competitions,
    conferences: w.conferences,
    venues: w.venues,
    teams: w.teams,
    cultures: [...w.cultures.values()],
    people: people ? [...people].sort((a, b) => a - b).flatMap((id) => { const p = w.people.get(id); return p ? [p] : []; }) : [...w.people.values()],
    jobs: [...w.jobs.values()],
    rosterSlots,
  };
}

/**
 * The observer of the user in the seat: the scopes the staff policy opens for the seat team's head coach
 * seat (ASSUMED_DEFAULT_SEAT_POLICY, a named assumption until S3 supplies the policy). The season session
 * puts the user in charge of the seat team's games, so the head coach seat is the one he reads through.
 */
export function seatObserver(w: LiveWorld, teamId: number, personId: number | null): Observer {
  const team = w.teams.find((t) => t.id === teamId);
  let head: JobRecord | undefined;
  for (const j of w.jobs.values()) if (j.teamId === teamId && (!head || j.rung > head.rung || (j.rung === head.rung && j.id < head.id))) head = j;
  const scopes = head ? [...ASSUMED_DEFAULT_SEAT_POLICY.staff(head, team)].sort() : ['team'];
  return { personId, teamScopes: { [String(teamId)]: scopes } };
}

/** A team's circle: its players, the holders of its staff seats, its owner, athletic director and president. */
export function teamCircle(w: LiveWorld, teamId: number): Set<number> {
  const ids = new Set<number>(w.rosters.get(teamId) ?? []);
  for (const j of w.jobs.values()) if (j.teamId === teamId && j.holderPersonId !== null) ids.add(j.holderPersonId);
  const t = w.teams.find((x) => x.id === teamId) as { ownerPersonId?: number | null; athleticDirectorPersonId?: number | null; presidentPersonId?: number | null } | undefined;
  for (const id of [t?.ownerPersonId, t?.athleticDirectorPersonId, t?.presidentPersonId]) if (typeof id === 'number') ids.add(id);
  return ids;
}

/** The seat team's world as the user may read it, people limited to the team's circle. Build it afresh after the world moves. */
export function seatObservedWorld(w: LiveWorld, teamId: number, personId: number | null): ObservedWorld {
  return new ObservedWorld(tablesOf(liveWorldTables(w, teamCircle(w, teamId))), seatObserver(w, teamId, personId));
}

interface RuleRow { readonly key: string; readonly value: unknown; readonly factId?: string }

/**
 * Roster list limits from the league rules file the season was built from (C5.1.1, T5): pro, the 53-man
 * active/inactive list (`roster.active_inactive_limit`) and the practice squad (`roster.practice_squad_size`),
 * or in the offseason (`offseason` true, see offseasonRosterPhase) the 90-man offseason roster
 * (`roster.offseason_limit`) and no practice squad (it forms after the cutdown, C5.6.1); college, the roster
 * limit (`league.roster_limit`). A key missing from the file leaves that list unlimited.
 */
export function rosterLimits(leagueRules: { readonly values?: readonly RuleRow[] } | undefined, level: 'pro' | 'college', offseason = false): Record<string, number | null> {
  const num = (key: string): number | null => {
    const v = leagueRules?.values?.find((r) => r.key === key)?.value;
    return typeof v === 'number' ? v : null;
  };
  if (level === 'pro' && offseason) return { [OFFSEASON_ROSTER_LIST]: num('roster.offseason_limit') };
  return level === 'pro'
    ? { [WORLD_ROSTER_LIST]: num('roster.active_inactive_limit'), practice_squad: num('roster.practice_squad_size') }
    : { [WORLD_ROSTER_LIST]: num('league.roster_limit') };
}

/** The roster list limits in force for the seat's world now (the offseason roster at pro week 0, else the season's lists). */
export function worldRosterLimits(w: Pick<LiveWorld, 'week'>, leagueRules: { readonly values?: readonly RuleRow[] } | undefined, level: 'pro' | 'college'): Record<string, number | null> {
  return rosterLimits(leagueRules, level, offseasonRosterPhase(w, level));
}

/**
 * What changes when a club's roster screen must be read again: the world's passes and week, the club's roster
 * array and the roster lists store (a move replaces both, never edits them in place, LR-01). Compare by identity.
 */
export function rosterMarks(w: LiveWorld, teamId: number): readonly unknown[] {
  return [w.passes, w.week, w.rosters?.get(teamId), w.systemState?.get(loop.ROSTER_LISTS_KEY)];
}
