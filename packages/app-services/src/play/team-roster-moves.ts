// The roster moves screen in a career (G-70, H6): the seat club's roster engine state from the career year
// (G-15, `CareerYear.leagueRosters`), the club's power arrangement (L5.2.1), this week's game from the season
// session, the user's depth chart and the injury report. Moves go through the roster engine's commands with the
// decider check first; an accepted elevation is filed through the career year, so the world's rosters see it.
// The coach's working game-day list and his submitted list live in the world's system state, so they ride in the save.
//
// Decisions (DECISIONS.md RM-01 to RM-04):
// RM-01 The club's power arrangement is drawn once from the world seed and the club (stream `career.power`) with
//       the L5.2.1 club odds or the T9.1.1 program default (career `bosses.generatePower`), as the world draws an
//       owner's profile (world money `ownerProfile`). It is stored nowhere: the same world gives the same arrangement.
// RM-02 L5.2.1 arrangement to the roster engine's: head coach (and the college program default) holds the roster:
//       coach final say; a general manager, or split duties kept by him: gm final say; split duties kept by the
//       owner: split to owner; an owner or another executive: owner final say. A contracts field held by someone
//       other than the roster holder becomes a clause on the contract moves (sign, claim, trade).
// RM-03 A user who is not the club's head coach decides no roster move: every move is a request (S3: the head
//       coach's own fields are the game-day list, the depth chart and elevations, L5.2.6, H6.2.1).
// RM-04 A fixture with no day (postseason pairings before they are scheduled) gives no week: no deadline markers
//       and no list lock until it has one.
import { stream } from '@gm/engine-core';
import { bosses } from '@gm/career';
import { roster } from '@gm/league';
import { ruleSetValues } from '@gm/rules-data';
import type { loop } from '@gm/world';
import { fileMove, setActive, setEmergencyQb, submitList, type MoveContext } from '../commands/roster-moves/index.ts';
import { buildRosterMovesView, type DepthUnit, type PlayerCard, type PowerInput, type RosterMovesView } from '../read-models/roster-moves/index.ts';
import type { CareerYear } from './career-year.ts';
import { ruleSetOf } from './team-cap.ts';
import { seatChart } from './team-depth.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key of the coach's game-day list for the coming game. */
export const GAME_DAY_LIST_KEY = 'career.gameDayList';
/** J13 stream of a club's L5.2.1 power arrangement (RM-01). */
export const STREAM_POWER = 'career.power';

interface StoredList {
  readonly teamId: number;
  /** Season game id the list is for; a list for another game is stale and ignored. */
  readonly gameId: number | null;
  readonly list: roster.GameDayList;
  readonly submitted: boolean;
}

/** The club's L5.2.1 power arrangement (RM-01). */
export function clubPower(w: LiveWorld, teamId: number): bosses.Power {
  const t = w.teams.find((x) => x.id === teamId) as { ownerPersonId?: number | null; athleticDirectorPersonId?: number | null } | undefined;
  return bosses.generatePower(
    { ownerPersonId: t?.ownerPersonId ?? null, athleticDirectorPersonId: t?.athleticDirectorPersonId ?? null },
    stream(w.seed, STREAM_POWER, [teamId]),
  );
}

const CONTRACT_MOVES: readonly roster.DecidedMove[] = ['sign_free_agent', 'sign_practice_squad', 'sign_from_practice_squad', 'claim', 'trade'];
const ALL_MOVES: readonly roster.DecidedMove[] = [
  'game_day_list', 'depth_chart', 'elevate', 'protect', 'sign_free_agent', 'sign_from_practice_squad', 'sign_practice_squad',
  'claim', 'release', 'place_reserve', 'activate', 'open_return_window', 'trade',
];

function deciderOfHolder(h: bosses.Holder): roster.Decider {
  return h === 'head_coach' ? 'coach' : h === 'owner' || h === 'executive' || h === 'athletic_director' ? 'owner' : 'gm';
}

/** The roster engine's power input for the seat (RM-02, RM-03). */
export function seatPowerInput(w: LiveWorld, teamId: number, userIsHeadCoach: boolean): PowerInput {
  const p = clubPower(w, teamId);
  const arrangement: roster.PowerArrangement =
    p.finalSay.roster === 'head_coach' ? 'coach_final_say'
      : p.arrangement === 'split' ? (p.finalSay.draft === 'owner' ? 'split_to_owner' : 'gm_final_say')
        : p.finalSay.roster === 'owner' || p.finalSay.roster === 'executive' ? 'owner_final_say' : 'gm_final_say';
  const clauses: Partial<Record<roster.DecidedMove, roster.Decider>> = {};
  if (p.finalSay.contracts !== p.finalSay.roster && p.finalSay.contracts !== 'unused') {
    for (const m of CONTRACT_MOVES) clauses[m] = deciderOfHolder(p.finalSay.contracts);
  }
  if (!userIsHeadCoach) for (const m of ALL_MOVES) clauses[m] = 'joint';
  return { arrangement, clauses };
}

/** Is the user the seat club's head coach (or the only staff, with no chart)? */
export function userHeadsClub(w: LiveWorld, teamId: number, userPersonId: number | null): boolean {
  if (userPersonId === null) return true;
  return headCoachOf(w, teamId) === userPersonId || headCoachOf(w, teamId) === null;
}

/** The holder of the club's top staff seat (the head coach chair, highest rung; team-world `seatObserver`), or null when vacant. */
export function headCoachOf(w: LiveWorld, teamId: number): number | null {
  let head: { rung: number; id: number; holderPersonId: number | null } | undefined;
  for (const j of w.jobs.values()) if (j.teamId === teamId && (!head || j.rung > head.rung || (j.rung === head.rung && j.id < head.id))) head = j;
  return head?.holderPersonId ?? null;
}

function cardsOf(w: LiveWorld, teamId: number): PlayerCard[] {
  return [...(w.rosters.get(teamId) ?? [])].sort((a, b) => a - b).map((id) => {
    const p = w.people.get(id) as { name?: { first?: string; last?: string; suffix?: string | null }; playing?: { position?: string } } | undefined;
    const name = [p?.name?.first, p?.name?.last, p?.name?.suffix].filter((x) => !!x).join(' ') || `#${id}`;
    return { personId: id, name, position: p?.playing?.position ?? '' };
  });
}

/** The injury report as the staff know it (D11 world health cases known to the staff): out while not cleared, else questionable. */
function designationsOf(w: LiveWorld, teamId: number): Record<string, string | null> {
  const ids = new Set(w.rosters.get(teamId) ?? []);
  const cases = (w.systemState.get('health') as { cases?: readonly { personId: number; shown?: { known?: boolean; state?: string } }[] } | undefined)?.cases ?? [];
  const out: Record<string, string | null> = {};
  for (const c of cases) {
    if (!ids.has(c.personId) || c.shown?.known !== true) continue;
    out[String(c.personId)] = c.shown.state === 'not_cleared' ? 'out' : 'questionable';
  }
  return out;
}

function depthOf(w: LiveWorld, teamId: number): DepthUnit[] {
  const chart = seatChart(w, teamId);
  return Object.entries(chart.units).map(([unitId, roles]) => ({ unitId, roles: roles as Record<string, number[]> })).sort((a, b) => (a.unitId < b.unitId ? -1 : 1));
}

/** This week's game as the roster engine reads it, or null (bye, season over, RM-04). */
export function seatWeek(year: CareerYear): { week: roster.WeekInput; gameId: number } | null {
  const t = year.season.today();
  const g = t.nextGame;
  if (!g || g.dayIndex === null) return null;
  const minute = g.kickoffMinute ?? 13 * 60;
  const seatId = t.seatTeamId;
  const prev = year.season.state.games
    .filter((x) => x.fixture.home === seatId || x.fixture.away === seatId)
    .map((x) => x.fixture.dayIndex).filter((d): d is number => d !== null && d < g.dayIndex!);
  return {
    gameId: g.gameId,
    week: { kickoff: { dayIndex: g.dayIndex, hour: Math.floor(minute / 60) }, previousGameDay: prev.length ? Math.max(...prev) : null, tradeDeadlineWeek: false },
  };
}

export interface SeatRosterArgs {
  readonly year: CareerYear;
  readonly teamId: number;
  readonly level: 'pro' | 'college';
  readonly userPersonId: number | null;
  /** The season's rule set id (`substitution.max_players`, B2). */
  readonly ruleSetId: string;
}

function sideSizeOf(a: SeatRosterArgs): number {
  return ruleSetOf(ruleSetValues(a.ruleSetId), a.level).num('substitution.max_players');
}

function contextOf(a: SeatRosterArgs): MoveContext & { gameId: number | null } {
  const w = a.year.world;
  const { state, rules } = a.year.leagueRosters();
  const wk = seatWeek(a.year);
  return { clubId: a.teamId, state, rules, power: seatPowerInput(w, a.teamId, userHeadsClub(w, a.teamId, a.userPersonId)), week: wk?.week ?? null, gameId: wk?.gameId ?? null };
}

function storedList(w: LiveWorld, teamId: number, gameId: number | null): StoredList | null {
  const s = w.systemState.get(GAME_DAY_LIST_KEY) as StoredList | undefined;
  return s && s.teamId === teamId && s.gameId === gameId ? s : null;
}

/** The roster moves view for the seat club. */
export function seatRosterMovesView(a: SeatRosterArgs): RosterMovesView {
  const w = a.year.world;
  const ctx = contextOf(a);
  return buildRosterMovesView({
    clubId: a.teamId, state: ctx.state, rules: ctx.rules, sideSize: sideSizeOf(a), week: ctx.week, power: ctx.power,
    cards: cardsOf(w, a.teamId), designations: designationsOf(w, a.teamId), depth: depthOf(w, a.teamId),
    working: storedList(w, a.teamId, ctx.gameId)?.list ?? null,
  });
}

export type SeatRosterIntent =
  | { readonly kind: 'set_active'; readonly personId: number; readonly active: boolean }
  | { readonly kind: 'emergency_qb'; readonly personId: number | null }
  | { readonly kind: 'use_staff_list' }
  | { readonly kind: 'submit_list'; readonly confirmedGaps: readonly string[] }
  | { readonly kind: 'elevate'; readonly personId: number };

/** What came of an intent: done, a request to the decider, or a refusal with what would fix it. */
export type SeatRosterOutcome =
  | { readonly ok: true; readonly kind: 'done' | 'request' }
  | { readonly ok: false; readonly rule: string; readonly message: string; readonly fix: string };

/** The submitted game-day list for the coming game, or null (the season plays the staff's list). */
export function submittedList(year: CareerYear, teamId: number): roster.GameDayList | null {
  const wk = seatWeek(year);
  const s = storedList(year.world, teamId, wk?.gameId ?? null);
  return s?.submitted ? s.list : null;
}

/** Applies one roster moves intent for the seat club. */
export function seatRosterIntent(a: SeatRosterArgs, i: SeatRosterIntent): SeatRosterOutcome {
  const w = a.year.world;
  const ctx = contextOf(a);
  const view = seatRosterMovesView(a);
  const working: roster.GameDayList = storedList(w, a.teamId, ctx.gameId)?.list ?? { clubId: a.teamId, actives: view.active?.staffDraft ?? [], emergencyQb: null };
  const keep = (list: roster.GameDayList, submitted = false): SeatRosterOutcome => {
    w.systemState.set(GAME_DAY_LIST_KEY, { teamId: a.teamId, gameId: ctx.gameId, list, submitted } satisfies StoredList);
    return { ok: true, kind: 'done' };
  };
  switch (i.kind) {
    case 'set_active': { const r = setActive(ctx, working, i.personId, i.active); return 'ok' in r ? r : keep(r); }
    case 'emergency_qb': { const r = setEmergencyQb(ctx, working, i.personId); return 'ok' in r ? r : keep(r); }
    case 'use_staff_list': return keep({ clubId: a.teamId, actives: view.active?.staffDraft ?? [], emergencyQb: null });
    case 'submit_list': {
      const r = submitList(ctx, working, { depth: depthOf(w, a.teamId), sideSize: sideSizeOf(a), designations: designationsOf(w, a.teamId), confirmedGaps: i.confirmedGaps });
      return r.ok ? keep(r.list, true) : r;
    }
    case 'elevate': {
      const tx: roster.Transaction = { type: 'elevate', clubId: a.teamId, personId: i.personId };
      const r = fileMove(ctx, tx, a.userPersonId ?? 0);
      if (!r.ok) return r;
      if (r.kind === 'request') return { ok: true, kind: 'request' };
      const filed = a.year.fileRosterMove(tx);
      return filed.ok ? { ok: true, kind: 'done' } : { ok: false, rule: filed.rule, message: filed.message, fix: filed.fix };
    }
  }
}
