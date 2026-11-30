// Owner meetings and interference in a live career (L5.1.2, L5.1.3, L5.3.3, L5.4.1; E4.2.2 relationship term).
// The career bosses module (`@gm/career` bosses) holds the rules; this file runs them on the user's head chair each
// world week and keeps what the screen needs under the systemState key `career.ownerOffice`.
//
// Flow, once a week while the user is a head coach whose team has an owner (or an athletic director, L5.4.1):
// - A meeting falls due on the boss's cadence (weekly or monthly by involvement, `meetingCadence`). The boss raises
//   1 to 3 items from the decision log and the seat's results (`pickMeetingItems`): fourth-down calls from
//   `career.decisionLog`, losses from the world results. The user answers each item (`answerOwnerItem`). Items
//   still open when the next meeting falls due count as a skipped meeting (`skippedMeeting`).
// - The boss may ask for something (`drawInterference`): play a player, hire or fire an assistant, keep a veteran,
//   a public remark, his presence. The user responds (`respondToOwner`); a request left a week is "say nothing".
// - Every memory the rules emit about the user lands on the holder's L1.1.1 record of him (`career.relationships`,
//   event kind `boss_dealing`). The world's coach turnover reads the boss's trust there monthly as the E4.2.2
//   relationship term (`ownerRelationship`, bound in CareerYear), so meetings move his confidence and job security.
//
// Decisions (OO-n, also in DECISIONS.md):
// OO-1 the boss's hidden weights are drawn once per person from a keyed stream (bosses `generateProfile`), with
//      patience taken from his patience facet so the meeting boss and the turnover decider agree on it.
// OO-2 results against expectation (E4 owns it) is the seat's regular-season win share so far against .500, times
//      2 (-1 to 1). Assumption until E4's expectation is read here.
// OO-3 a fourth-down call is sound on the information held when the staff model view did not class it clearly
//      wrong (N3.3.1); with no model view it counts as sound. It turned out well when the play worked.
// OO-4 the relationship term reads only records that exist: AI coaches have none yet, so only the user's chair moves.
// OO-5 (superseded 2026-11-29 by OO-6 to OO-8): complying now makes the change (owner-effects.ts).
// OO-11 an ask granted in the last 12 months (`ask.windowDays`) has "shown a return" (L5.1.4) once the seat's results
//      against expectation are above where they stood on the day of the grant. Assumption: the bible names no test.
// OO-12 one ask per meeting: the "ask" action belongs to a meeting (L5.1.4 "an ask action in owner meetings"), so
//      with no meeting open, or one already used, the action is refused.
// OO-13 a condition on a grant ("yes with a condition") is a promise that results against expectation rise above
//      their level on the day of the grant, tested at the next season review (L5.1.2 timeline promise, E4 test).
// OO-14 promises to the boss (a condition, keeping a veteran, firing an assistant by the season's end) are judged at
//      the season review: kept or broken writes the L1.3.1 promise strengths (players `promise.kept`, `promise.broken`)
//      on his record of the coach as a boss dealing.
// OO-15 the season review (L5.1.2) opens when the seat's season ends (CareerYear.runOffseason, before the season
//      point): one season item (results against expectation) and up to `meeting.maxItems - 1` logged items. The
//      season's requests and the answers given are listed with it (L5.2.6 acceptance).
import { stream } from '@gm/engine-core';
import { bosses, players } from '@gm/career';
import type { loop } from '@gm/world';
import type { WorldDate } from '@gm/schema';
import { RELATIONSHIPS_KEY, recordOf, relationshipStore } from '../relationships/index.ts';
import { decisionLogOf } from './decision-store.ts';
import {
  budgetSeats, chartBackups, fireStaff, hireStaff, nextBand, openStaffSlot, poolCoaches, promotePlayer, raiseStaffBudget, seatsCost, staffSlotTemplate,
} from './owner-effects.ts';

type LiveWorld = loop.LiveWorld;

/** systemState key of the owner office. */
export const OWNER_OFFICE_KEY = 'career.ownerOffice';
const STREAM = 'career.ownerOffice';
const HEAD = 'pos:head_coach';
const DAYS_PER_WEEK = 7;
const DAYS_PER_YEAR = 365;
const WEEKS_PER_YEAR = 53;
/** Monthly cadence: every 4 world weeks (the whole-week month, as the turnover relationship term). */
const MONTH_WEEKS = 4;
const HISTORY_KEEP = 40;

export type ItemKind = 'fourth_down' | 'loss' | 'season';

/** A logged decision or result the boss can raise (bosses `LoggedItem` plus what the screen shows). */
export interface OfficeItem extends bosses.LoggedItem {
  readonly kind: ItemKind;
  /** The decision id (`g<game>-r<request>`) or `loss:<gameId>`. */
  readonly ref: string;
  readonly gameId: number;
}

export interface OfficeMeeting {
  readonly id: number;
  readonly bossPersonId: number;
  readonly teamId: number;
  readonly date: WorldDate;
  readonly items: readonly OfficeItem[];
  /** Item id to the answer given. */
  readonly answers: Readonly<Record<string, bosses.MeetingAnswer>>;
  /** The season review after the last game (L5.1.2, OO-15). */
  readonly review?: boolean;
  /** The ask made at this meeting, if any (OO-12). */
  readonly ask?: OfficeAskResult;
}

/** What the coach can ask for (L5.1.4). Facilities are added when their sourced costs land. */
export const ASK_ITEMS = ['staff_slot', 'staff_budget'] as const;
export type AskItem = (typeof ASK_ITEMS)[number];

export interface OfficeAskResult {
  readonly item: AskItem;
  readonly outcome: bosses.AskOutcome;
  readonly reason: bosses.AskReason;
  /** Yearly cost in cents at the time of the ask. */
  readonly costCents: number;
  /** What the grant changed: job ids opened, the new band. */
  readonly changed: { readonly jobIds: readonly number[]; readonly band: string | null };
}

export interface OfficeGrant {
  readonly id: number;
  readonly item: AskItem;
  readonly day: number;
  readonly seasonYear: number;
  readonly costCents: number;
  /** Results against expectation on the day of the grant (OO-11). */
  readonly resultsAtGrant: number;
}

export type PromiseKind = 'results_up' | 'keep_veteran' | 'fire_by_season_end';

export interface OfficePromise {
  readonly id: number;
  readonly kind: PromiseKind;
  readonly bossPersonId: number;
  readonly teamId: number;
  readonly subjectPersonId: number | null;
  /** results_up: results against expectation it must beat. */
  readonly baseline: number;
  readonly madeSeason: number;
  /** The season whose review tests it. */
  readonly dueSeason: number;
  readonly status: 'open' | 'kept' | 'broken';
}

export interface OfficeRequest {
  readonly id: number;
  readonly bossPersonId: number;
  readonly teamId: number;
  readonly kind: bosses.InterferenceKind;
  readonly interest: bosses.OwnerInterest;
  readonly date: WorldDate;
  readonly weekIndex: number;
  /** The player or staff member the request names, or null. */
  readonly subjectPersonId: number | null;
}

export interface OfficeHistoryRow {
  readonly date: WorldDate;
  readonly kind: 'answer' | 'skipped' | 'request' | 'response' | 'signal' | 'ask' | 'promise' | 'review' | 'change';
  /** The rule's own key: the answer, the response, the request kind or the signal kind. */
  readonly key: string;
  readonly because: string;
}

export interface OwnerOfficeState {
  readonly version: 1;
  readonly profiles: Readonly<Record<string, bosses.BossProfile>>;
  readonly meeting: OfficeMeeting | null;
  readonly request: OfficeRequest | null;
  readonly lastMeetingWeek: number | null;
  readonly nextId: number;
  /** What the boss has done that the coach saw (the learned page, L5.1.1). */
  readonly incidents: readonly bosses.Incident[];
  readonly history: readonly OfficeHistoryRow[];
  /** The boss's last answers to the coach and the coach's refusals of him, for the standing read (L5.3.3). */
  readonly coachRefusals: number;
  /** Asks granted (L5.1.4), kept for the 12-month window (OO-11). Absent in saves from before 2026-11-29. */
  readonly grants?: readonly OfficeGrant[];
  readonly promises?: readonly OfficePromise[];
  /** The season of the last season review held (OO-15). */
  readonly lastReviewSeason?: number | null;
}

const EMPTY: OwnerOfficeState = { version: 1, profiles: {}, meeting: null, request: null, lastMeetingWeek: null, nextId: 1, incidents: [], history: [], coachRefusals: 0, grants: [], promises: [], lastReviewSeason: null };

export function ownerOfficeOf(world: LiveWorld): OwnerOfficeState {
  const s = world.systemState.get(OWNER_OFFICE_KEY) as OwnerOfficeState | undefined;
  return s ? { ...s, grants: s.grants ?? [], promises: s.promises ?? [], lastReviewSeason: s.lastReviewSeason ?? null } : EMPTY;
}

function save(world: LiveWorld, s: OwnerOfficeState): void {
  world.systemState.set(OWNER_OFFICE_KEY, s);
}

const dayOf = (d: WorldDate): number => d.seasonYear * DAYS_PER_YEAR + d.dayIndex;
const weekIndexOf = (world: LiveWorld): number => world.date.seasonYear * WEEKS_PER_YEAR + world.week;

/** The user's head chair: { teamId, boss, kind }, or null when he is not a head coach or nobody sits above him. */
export function userHeadChair(world: LiveWorld): { teamId: number; bossPersonId: number; kind: 'owner' | 'athletic_director' } | null {
  const u = world.userPersonId;
  if (u === null) return null;
  const jobs = [...world.jobs.values()].filter((j) => j.holderPersonId === u && j.positionId === HEAD).sort((a, b) => a.id - b.id);
  for (const j of jobs) {
    const t = world.teams.find((x) => x.id === j.teamId);
    if (!t) continue;
    if (t.ownerPersonId !== null) return { teamId: t.id, bossPersonId: t.ownerPersonId, kind: 'owner' };
    if (t.athleticDirectorPersonId !== null) return { teamId: t.id, bossPersonId: t.athleticDirectorPersonId, kind: 'athletic_director' };
  }
  return null;
}

function facetsOf(world: LiveWorld, personId: number): Readonly<Record<string, number>> {
  return world.people.get(personId)?.traitBlock.facets ?? {};
}

/** OO-1: the boss's profile, drawn once and kept. */
function profileOf(world: LiveWorld, s: OwnerOfficeState, bossPersonId: number, kind: bosses.BossKind): { profile: bosses.BossProfile; state: OwnerOfficeState } {
  const hit = s.profiles[String(bossPersonId)];
  if (hit) return { profile: hit, state: s };
  const drawn = bosses.generateProfile(bossPersonId, kind, stream(world.seed, `${STREAM}.profile`, [bossPersonId]));
  const patience = facetsOf(world, bossPersonId)['patience'];
  const profile: bosses.BossProfile = patience === undefined ? drawn : { ...drawn, weights: { ...drawn.weights, patience: Math.min(1, Math.max(0, patience / 100)) } };
  return { profile, state: { ...s, profiles: { ...s.profiles, [String(bossPersonId)]: profile } } };
}

/** The boss's side of the record toward the user (L1.1.1), neutral starting values when none is kept yet. */
export function bossRecord(world: LiveWorld, bossPersonId: number): bosses.BossRecord {
  const u = world.userPersonId;
  const r = u === null ? null : recordOf(world, bossPersonId, u);
  const fresh = players.newRecord({ holderId: bossPersonId, aboutId: u ?? 0, coachPlayerRegard: 0.5, season: world.date.seasonYear });
  const x = r ?? fresh;
  return { trust: x.trust, respect: x.respect, familiarity: x.familiarity };
}

/** The relationship the turnover's E4.2.2 term reads: the decider's trust in the head coach, where a record exists. */
export function ownerRelationship(world: LiveWorld, deciderPersonId: number, subjectPersonId: number): number | null {
  return recordOf(world, deciderPersonId, subjectPersonId)?.trust ?? null;
}

/** OO-2: the seat's regular-season win share so far against .500, as -1 to 1. */
export function resultsVsExpectation(world: LiveWorld, teamId: number): number {
  let g = 0, w = 0;
  for (const r of world.results) {
    if (r.seasonYear !== world.date.seasonYear || r.kind !== 'regular') continue;
    if (r.homeTeamId !== teamId && r.awayTeamId !== teamId) continue;
    const mine = r.homeTeamId === teamId ? r.homePoints - r.awayPoints : r.awayPoints - r.homePoints;
    g++; w += mine > 0 ? 1 : mine === 0 ? 0.5 : 0;
  }
  return g === 0 ? 0 : Math.max(-1, Math.min(1, 2 * (w / g - 0.5)));
}

/** What the boss can raise: the season's fourth-down calls (decision log) and the seat's losses (world results). */
export function loggedItems(world: LiveWorld, teamId: number): OfficeItem[] {
  const out: OfficeItem[] = [];
  const year = world.date.seasonYear;
  const weekOfGame = new Map<number, number>();
  for (const r of world.results) if (r.seasonYear === year) weekOfGame.set(r.gameId, r.week);
  const dayOfGame = (gameId: number): number => year * DAYS_PER_YEAR + (weekOfGame.get(gameId) ?? world.week) * DAYS_PER_WEEK;
  let id = 1;
  for (const g of decisionLogOf(world).games) {
    if (g.seasonYear !== year) continue;
    const views = new Map<string, string>();
    const results = new Map<string, string>();
    for (const e of g.entries) {
      const p = e.payload;
      if (p.kind === 'model_view' && p.view.kind === 'game_management') views.set(p.decisionId, p.view.class);
      if (p.kind === 'outcome') {
        const seen = (p.outcome.result as { seen?: unknown } | null)?.seen;
        results.set(p.decisionId, typeof seen === 'string' ? seen : 'unclear');
      }
    }
    for (const e of g.entries) {
      const p = e.payload;
      if (p.kind !== 'decision' || p.record.teamId !== teamId || p.record.type !== 'fourth_down') continue;
      const cls = views.get(p.record.id);
      out.push({
        id: id++, day: dayOfGame(g.gameId), interest: 'fourth_downs', football: true,
        soundOnInformation: cls !== 'clearly_wrong', outcomeGood: results.get(p.record.id) === 'worked',
        kind: 'fourth_down', ref: p.record.id, gameId: g.gameId,
      });
    }
  }
  for (const r of world.results) {
    if (r.seasonYear !== year || (r.homeTeamId !== teamId && r.awayTeamId !== teamId)) continue;
    const mine = r.homeTeamId === teamId ? r.homePoints - r.awayPoints : r.awayPoints - r.homePoints;
    if (mine >= 0) continue;
    out.push({ id: id++, day: dayOfGame(r.gameId), interest: 'wins_now', football: false, soundOnInformation: true, outcomeGood: false, kind: 'loss', ref: `loss:${r.gameId}`, gameId: r.gameId });
  }
  return out;
}

/** Writes the rules' events: memories on the holders' records of the user, signals and promises to the history. */
function applyEvents(world: LiveWorld, s: OwnerOfficeState, events: readonly bosses.BossEvent[]): OwnerOfficeState {
  const u = world.userPersonId;
  if (u === null || events.length === 0) return s;
  const records: Record<string, players.RelationshipRecord> = { ...relationshipStore(world).records };
  const history: OfficeHistoryRow[] = [];
  for (const ev of events) {
    if (ev.type === 'memory') {
      if (ev.aboutPersonId !== null || ev.holderPersonId === u) continue; // only records of the user are kept here (G-24)
      const k = `${ev.holderPersonId}:${u}`;
      const r = records[k] ?? players.newRecord({ holderId: ev.holderPersonId, aboutId: u, coachPlayerRegard: 0.5, season: world.date.seasonYear });
      records[k] = players.applyEvent(r, { kind: 'boss_dealing', date: world.date, strength: ev.strength }, facetsOf(world, ev.holderPersonId)).record;
    } else if (ev.type === 'signal') {
      history.push({ date: world.date, kind: 'signal', key: `${ev.to}.${ev.kind}`, because: ev.because });
    }
  }
  world.systemState.set(RELATIONSHIPS_KEY, { records });
  return { ...s, history: [...s.history, ...history].slice(-HISTORY_KEEP) };
}

function pushHistory(s: OwnerOfficeState, row: OfficeHistoryRow): OwnerOfficeState {
  return { ...s, history: [...s.history, row].slice(-HISTORY_KEEP) };
}

function incident(s: OwnerOfficeState, kind: bosses.IncidentKind, day: number, detail: string | number): OwnerOfficeState {
  const id = s.incidents.length === 0 ? 1 : s.incidents[s.incidents.length - 1]!.id + 1;
  return { ...s, incidents: [...s.incidents, { id, kind, day, detail }] };
}

/** The person a request names (keyed draw), or null for kinds that name nobody. */
function subjectOf(world: LiveWorld, req: bosses.InterferenceRequest, teamId: number, profile: bosses.BossProfile, weekIndex: number): number | null {
  const u = world.userPersonId;
  const st = stream(world.seed, `${STREAM}.subject`, [profile.personId, weekIndex]);
  if (req.kind === 'play_player' || req.kind === 'keep_veteran') {
    if (profile.favouredPersonId !== null && req.kind === 'play_player') return profile.favouredPersonId;
    const roster = [...(world.rosters.get(teamId) ?? [])].sort((a, b) => a - b);
    if (roster.length === 0) return null;
    if (req.kind === 'keep_veteran') {
      const age = (id: number): number => world.date.seasonYear - (world.people.get(id)?.birthDate?.seasonYear ?? world.date.seasonYear);
      return [...roster].sort((a, b) => age(b) - age(a) || a - b)[0]!;
    }
    // "Play this player" names a backup on the club's chart (OO-6), else anyone on the roster.
    const backups = chartBackups(world, teamId);
    const from = backups.length > 0 ? backups : roster;
    return from[st.int(0, from.length - 1)]!;
  }
  if (req.kind === 'hire_staff') {
    const coaches = poolCoaches(world);
    return coaches.length === 0 ? null : coaches[st.int(0, coaches.length - 1)]!;
  }
  if (req.kind === 'fire_staff') {
    const staff = [...world.jobs.values()].filter((j) => j.teamId === teamId && j.holderPersonId !== null && j.holderPersonId !== u && j.positionId !== HEAD)
      .sort((a, b) => b.rung - a.rung || a.id - b.id).map((j) => j.holderPersonId!);
    return staff.length === 0 ? null : staff[st.int(0, Math.min(staff.length, 3) - 1)]!;
  }
  return null;
}

/**
 * The week's office, called by CareerYear before the world's weekly pass (so this week's memories reach the
 * turnover's monthly relationship read). Returns what happened, for tests and the week report.
 */
export function ownerWeek(world: LiveWorld): { readonly meeting: boolean; readonly skipped: boolean; readonly request: boolean } {
  const chair = userHeadChair(world);
  let s = ownerOfficeOf(world);
  if (!chair) {
    if (s.meeting || s.request) save(world, { ...s, meeting: null, request: null });
    return { meeting: false, skipped: false, request: false };
  }
  const got = profileOf(world, s, chair.bossPersonId, chair.kind);
  s = got.state;
  const p = got.profile;
  const today = dayOf(world.date);
  const weekIndex = weekIndexOf(world);
  let skipped = false;
  let meeting = false;
  // A meeting from another boss or team (a new job) is dropped without cost.
  if (s.meeting && (s.meeting.bossPersonId !== p.personId || s.meeting.teamId !== chair.teamId)) s = { ...s, meeting: null };
  if (s.request && (s.request.bossPersonId !== p.personId || s.request.teamId !== chair.teamId)) s = { ...s, request: null };
  const period = bosses.meetingCadence(p) === 'weekly' ? 1 : MONTH_WEEKS;
  if (s.lastMeetingWeek === null || weekIndex - s.lastMeetingWeek >= period) {
    if (s.meeting && s.meeting.items.some((it) => s.meeting!.answers[String(it.id)] === undefined)) {
      s = applyEvents(world, s, bosses.skippedMeeting(p, today));
      s = pushHistory(s, { date: world.date, kind: 'skipped', key: 'meeting.skipped', because: `meeting ${s.meeting!.id} left unanswered` });
      skipped = true;
    }
    const pool = loggedItems(world, chair.teamId);
    const items = pool.length === 0 ? [] : bosses.pickMeetingItems(p, pool, today, stream(world.seed, `${STREAM}.items`, [p.personId, weekIndex])) as OfficeItem[];
    s = { ...s, meeting: items.length === 0 ? null : { id: s.nextId, bossPersonId: p.personId, teamId: chair.teamId, date: world.date, items, answers: {} }, nextId: s.nextId + 1, lastMeetingWeek: weekIndex };
    meeting = items.length > 0;
    if (meeting) for (const it of items) s = incident(s, 'asked_about', today, it.kind === 'fourth_down' ? 'fourth downs' : 'losses');
  }
  // A request left unanswered a week is "say nothing" (L5.1.3 presence answer; for other kinds, no answer given).
  if (s.request && weekIndex > s.request.weekIndex) s = respond(world, s, p, 'say_nothing');
  let request = false;
  if (!s.request) {
    const rec = bossRecord(world, p.personId);
    const req = bosses.drawInterference(p, rec, resultsVsExpectation(world, chair.teamId), today, stream(world.seed, `${STREAM}.interference`, [p.personId, weekIndex]));
    if (req) {
      s = { ...s, request: { id: s.nextId, bossPersonId: p.personId, teamId: chair.teamId, kind: req.kind, interest: req.interest, date: world.date, weekIndex, subjectPersonId: subjectOf(world, req, chair.teamId, p, weekIndex) }, nextId: s.nextId + 1 };
      s = pushHistory(s, { date: world.date, kind: 'request', key: req.kind, because: `interest ${req.interest}` });
      s = incident(s, req.kind === 'public_remark' ? 'public_remark' : 'interfered', today, req.kind);
      request = true;
    }
  }
  save(world, s);
  return { meeting, skipped, request };
}

/** The user answers one raised item (L5.1.2). Throws when no meeting is open or the item is not on it. */
export function answerOwnerItem(world: LiveWorld, itemId: number, answer: bosses.MeetingAnswer, blamedStaffPersonId: number | null = null): void {
  let s = ownerOfficeOf(world);
  const m = s.meeting;
  if (!m) throw new Error('owner office: no meeting is open');
  const item = m.items.find((it) => it.id === itemId);
  if (!item) throw new Error(`owner office: item ${itemId} is not on the agenda`);
  if (m.answers[String(itemId)] !== undefined) throw new Error(`owner office: item ${itemId} is already answered`);
  if (!bosses.MEETING_ANSWERS.includes(answer)) throw new Error(`owner office: unknown answer ${answer}`);
  const p = s.profiles[String(m.bossPersonId)]!;
  const events = bosses.answerItem(p, item, answer, { bossPersonId: m.bossPersonId, day: dayOf(world.date), blamedStaffPersonId });
  s = applyEvents(world, s, events);
  s = { ...s, meeting: { ...m, answers: { ...m.answers, [String(itemId)]: answer } } };
  s = pushHistory(s, { date: world.date, kind: 'answer', key: answer, because: `${item.kind} ${item.ref}` });
  save(world, s);
}

function respond(world: LiveWorld, s: OwnerOfficeState, p: bosses.BossProfile, response: bosses.InterferenceResponse): OwnerOfficeState {
  const r = s.request!;
  const visible = response !== 'refuse_with_reasons' && response !== 'refuse_flatly' && response !== 'ask_to_stay_away' && response !== 'say_nothing' && response !== 'through_gm' && r.kind === 'play_player';
  const events = bosses.respondToInterference(p, { kind: r.kind, interest: r.interest, day: dayOf(r.date) }, response, {
    day: dayOf(world.date), visibleNonFootball: visible, displacedPlayerId: null,
  });
  let next = applyEvents(world, { ...s, request: null }, events);
  if (response === 'comply' || response === 'comply_partly') next = complyEffect(world, next, r, response === 'comply');
  const refusal = response === 'refuse_with_reasons' || response === 'refuse_flatly' || response === 'ask_to_stay_away';
  if (refusal) next = { ...next, coachRefusals: next.coachRefusals + 1 };
  return pushHistory(next, { date: world.date, kind: 'response', key: response, because: `${r.kind} (interest ${r.interest})` });
}

/** OO-6 to OO-8, OO-14: what complying changes in the world, with a history row naming it. */
function complyEffect(world: LiveWorld, s: OwnerOfficeState, r: OfficeRequest, fully: boolean): OwnerOfficeState {
  const who = r.subjectPersonId;
  const row = (key: string, because: string) => pushHistory(s, { date: world.date, kind: 'change', key, because });
  if (r.kind === 'play_player' && who !== null) {
    const m = promotePlayer(world, r.teamId, who, fully);
    return m ? row('depth_chart', `person ${who} ${m.unitId}/${m.job} place ${m.from + 1} to ${m.to + 1}`) : s;
  }
  if (r.kind === 'fire_staff' && who !== null) {
    if (!fully) return addPromise(world, s, { kind: 'fire_by_season_end', bossPersonId: r.bossPersonId, teamId: r.teamId, subjectPersonId: who, baseline: 0 });
    const jobs = fireStaff(world, r.teamId, who);
    return jobs.length ? row('staff_fired', `person ${who} out of job ${jobs.join(', ')}`) : s;
  }
  if (r.kind === 'hire_staff' && who !== null) {
    const j = hireStaff(world, r.teamId, who, fully);
    return j ? row('staff_hired', `person ${who} into job ${j.id} (${j.positionId})`) : s;
  }
  if (r.kind === 'keep_veteran' && who !== null && fully) {
    return addPromise(world, s, { kind: 'keep_veteran', bossPersonId: r.bossPersonId, teamId: r.teamId, subjectPersonId: who, baseline: 0 });
  }
  return s;
}

function addPromise(world: LiveWorld, s: OwnerOfficeState, p: Omit<OfficePromise, 'id' | 'madeSeason' | 'dueSeason' | 'status'>, dueSeason = world.date.seasonYear): OwnerOfficeState {
  const year = world.date.seasonYear;
  const promise: OfficePromise = { ...p, id: s.nextId, madeSeason: year, dueSeason, status: 'open' };
  return pushHistory({ ...s, nextId: s.nextId + 1, promises: [...(s.promises ?? []), promise] }, { date: world.date, kind: 'promise', key: `${p.kind}.open`, because: p.subjectPersonId === null ? 'results' : `person ${p.subjectPersonId}` });
}

/** The user responds to the open request (L5.1.3). Throws with no open request. */
export function respondToOwner(world: LiveWorld, response: bosses.InterferenceResponse): void {
  const s = ownerOfficeOf(world);
  if (!s.request) throw new Error('owner office: no request is open');
  if (!bosses.INTERFERENCE_RESPONSES.includes(response)) throw new Error(`owner office: unknown response ${response}`);
  save(world, respond(world, s, s.profiles[String(s.request.bossPersonId)]!, response));
}

// ---- L5.1.4 resource asks ---------------------------------------------------------------------------------

/** OO-11: grants in the window that have not yet shown a return. */
export function unreturnedGrants(world: LiveWorld, teamId: number): number {
  const s = ownerOfficeOf(world);
  const today = dayOf(world.date);
  const now = resultsVsExpectation(world, teamId);
  return (s.grants ?? []).filter((g) => today - g.day < bosses.param('ask.windowDays') && now <= g.resultsAtGrant).length;
}

export interface AskOption {
  readonly item: AskItem;
  /** Yearly cost in cents (sourced pay bands of the seats it opens), null when nothing can be opened. */
  readonly costCents: number | null;
  readonly available: boolean;
  /** The seats it would open and the band it would reach. */
  readonly seats: number;
  readonly band: string | null;
}

/** What each ask would cost and change now. */
export function askOptions(world: LiveWorld, teamId: number): AskOption[] {
  const slot = staffSlotTemplate(world, teamId);
  const team = world.teams.find((t) => t.id === teamId);
  const band = team ? nextBand(team) : null;
  const seats = budgetSeats(world, teamId);
  return [
    { item: 'staff_slot', costCents: slot ? seatsCost(world, [slot]) : null, available: slot !== null, seats: slot ? 1 : 0, band: null },
    { item: 'staff_budget', costCents: band ? seatsCost(world, seats) : null, available: band !== null, seats: seats.length, band },
  ];
}

/**
 * The coach asks the boss for something at the open meeting (L5.1.4, OO-12). The boss answers by bosses
 * `resolveAsk` (spending weight, trust, results, unreturned grants); a grant changes the club at once
 * (owner-effects.ts) and a condition goes to the promise list (OO-13). Throws with no meeting open, an ask already
 * made, or an item that cannot be granted.
 */
export function askOwner(world: LiveWorld, item: AskItem): OfficeAskResult {
  let s = ownerOfficeOf(world);
  const m = s.meeting;
  if (!m) throw new Error('owner office: no meeting is open');
  if (m.ask) throw new Error('owner office: an ask was already made at this meeting');
  const opt = askOptions(world, m.teamId).find((o) => o.item === item);
  if (!opt) throw new Error(`owner office: unknown ask ${item}`);
  if (!opt.available || opt.costCents === null) throw new Error(`owner office: ${item} cannot be granted (nothing left to open)`);
  const p = s.profiles[String(m.bossPersonId)]!;
  const rve = resultsVsExpectation(world, m.teamId);
  const answer = bosses.resolveAsk(p, bossRecord(world, m.bossPersonId), { costUsd: opt.costCents / 100, resultsVsExpectation: rve, unreturnedGrants: unreturnedGrants(world, m.teamId) },
    stream(world.seed, `${STREAM}.ask`, [m.bossPersonId, m.id]));
  let changed: OfficeAskResult['changed'] = { jobIds: [], band: null };
  if (answer.outcome === 'yes' || answer.outcome === 'yes_with_condition') {
    if (item === 'staff_slot') {
      const j = openStaffSlot(world, m.teamId);
      changed = { jobIds: j ? [j.id] : [], band: null };
    } else {
      const seats = raiseStaffBudget(world, m.teamId);
      changed = { jobIds: seats.map((j) => j.id), band: world.teams.find((t) => t.id === m.teamId)?.resourceBand ?? null };
    }
    const grant: OfficeGrant = { id: s.nextId, item, day: dayOf(world.date), seasonYear: world.date.seasonYear, costCents: opt.costCents, resultsAtGrant: rve };
    s = { ...s, nextId: s.nextId + 1, grants: [...(s.grants ?? []).filter((g) => dayOf(world.date) - g.day < bosses.param('ask.windowDays')), grant] };
    if (answer.outcome === 'yes_with_condition') {
      s = addPromise(world, s, { kind: 'results_up', bossPersonId: m.bossPersonId, teamId: m.teamId, subjectPersonId: null, baseline: rve }, m.review ? world.date.seasonYear + 1 : world.date.seasonYear);
    }
  }
  s = incident(s, answer.outcome === 'yes' || answer.outcome === 'yes_with_condition' ? 'spent_big' : 'refused_spend', dayOf(world.date), item);
  const result: OfficeAskResult = { item, outcome: answer.outcome, reason: answer.reason, costCents: opt.costCents, changed };
  s = { ...s, meeting: { ...s.meeting!, ask: result } };
  s = pushHistory(s, { date: world.date, kind: 'ask', key: `${item}.${answer.outcome}`, because: answer.reason });
  save(world, s);
  return result;
}

// ---- L5.1.2 season review and promises --------------------------------------------------------------------

/** L1.3.1 promise memory strengths, read from the players module's parameter file. */
function promiseStrength(kept: boolean): number {
  const name = `promise.${kept ? 'kept' : 'broken'}`;
  const row = players.PARAMS.params.find((x) => x.name === name);
  if (!row) throw new Error(`owner office: no players param ${name}`);
  return row.value;
}

/** OO-14: judges the promises due this season; kept or broken writes on the boss's record of the coach. */
function judgePromises(world: LiveWorld, s: OwnerOfficeState): OwnerOfficeState {
  const year = world.date.seasonYear;
  const u = world.userPersonId;
  const out: OfficePromise[] = [];
  let next = s;
  for (const p of s.promises ?? []) {
    if (p.status !== 'open' || p.dueSeason > year) { out.push(p); continue; }
    const holds = (who: number) => [...world.jobs.values()].some((j) => j.teamId === p.teamId && j.holderPersonId === who);
    const kept = p.kind === 'results_up' ? resultsVsExpectation(world, p.teamId) > p.baseline
      : p.kind === 'keep_veteran' ? p.subjectPersonId !== null && (world.rosters.get(p.teamId) ?? []).includes(p.subjectPersonId)
        : p.subjectPersonId !== null && !holds(p.subjectPersonId);
    out.push({ ...p, status: kept ? 'kept' : 'broken' });
    if (u !== null) {
      const strength = promiseStrength(kept);
      next = applyEvents(world, next, [{ type: 'memory', holderPersonId: p.bossPersonId, aboutPersonId: null, kind: `promise_${kept ? 'kept' : 'broken'}.${p.kind}`, strength, day: dayOf(world.date), because: `promise ${p.id} judged at the season review` }]);
    }
    next = pushHistory(next, { date: world.date, kind: 'promise', key: `${p.kind}.${kept ? 'kept' : 'broken'}`, because: p.subjectPersonId === null ? 'results' : `person ${p.subjectPersonId}` });
  }
  return { ...next, promises: out };
}

/**
 * OO-15: the season review after the seat's last game, called by CareerYear.runOffseason before the season point.
 * Returns whether one opened. Nothing opens below a head chair (a fired coach's review is the firing, E4).
 */
export function openSeasonReview(world: LiveWorld): boolean {
  const chair = userHeadChair(world);
  if (!chair) return false;
  let s = ownerOfficeOf(world);
  const year = world.date.seasonYear;
  if (s.lastReviewSeason === year) return false;
  const got = profileOf(world, s, chair.bossPersonId, chair.kind);
  s = got.state;
  const p = got.profile;
  const today = dayOf(world.date);
  const open = s.meeting;
  if (open && open.bossPersonId === p.personId && open.items.some((it) => open.answers[String(it.id)] === undefined)) {
    s = applyEvents(world, s, bosses.skippedMeeting(p, today));
    s = pushHistory(s, { date: world.date, kind: 'skipped', key: 'meeting.skipped', because: `meeting ${open.id} left unanswered at the season's end` });
  }
  s = judgePromises(world, s);
  const rve = resultsVsExpectation(world, chair.teamId);
  const pool = loggedItems(world, chair.teamId);
  const seasonItem: OfficeItem = {
    id: pool.length + 1, day: today, interest: 'wins_now', football: false, soundOnInformation: true, outcomeGood: rve > 0,
    kind: 'season', ref: `season:${year}`, gameId: 0,
  };
  const picked = pool.length === 0 ? [] : bosses.pickMeetingItems(p, pool, today, stream(world.seed, `${STREAM}.review`, [p.personId, year])) as OfficeItem[];
  const items = [seasonItem, ...picked.slice(0, Math.max(0, bosses.param('meeting.maxItems') - 1))];
  s = { ...s, meeting: { id: s.nextId, bossPersonId: p.personId, teamId: chair.teamId, date: world.date, items, answers: {}, review: true }, nextId: s.nextId + 1, lastMeetingWeek: weekIndexOf(world), lastReviewSeason: year };
  s = pushHistory(s, { date: world.date, kind: 'review', key: `season.${year}`, because: `results against expectation ${rve >= 0 ? 'met' : 'missed'}` });
  for (const it of items) s = incident(s, 'asked_about', today, it.kind === 'fourth_down' ? 'fourth downs' : it.kind === 'season' ? 'the season' : 'losses');
  save(world, s);
  return true;
}

// ---- the screen's view ------------------------------------------------------------------------------------

export interface OwnerOfficeView {
  readonly bossPersonId: number;
  readonly bossKind: 'owner' | 'athletic_director';
  readonly cadence: 'weekly' | 'monthly';
  /** World week of the next meeting. */
  readonly nextMeetingWeek: number;
  /** L5.3.3: the one-line read in words, never a number. */
  readonly standing: bosses.StandingLine;
  readonly meeting: {
    readonly id: number; readonly date: WorldDate; readonly review: boolean;
    readonly items: readonly { readonly itemId: number; readonly kind: ItemKind; readonly gameId: number; readonly ref: string; readonly answer: bosses.MeetingAnswer | null }[];
    /** The ask made at this meeting (OO-12), or null while the ask is still open to the coach. */
    readonly ask: OfficeAskResult | null;
  } | null;
  /** L5.1.4: what the coach can ask for now, with cost. */
  readonly asks: readonly AskOption[];
  /** L5.3.3 read before an ask: asks granted lately that have shown no return. */
  readonly unreturnedGrants: number;
  /** Promises to the boss, open and judged (L1.3.1 ledger, OO-14). */
  readonly promises: readonly OfficePromise[];
  /** The season's requests and the answers given (L5.2.6: both appear in the season review). */
  readonly seasonRequests: readonly OfficeHistoryRow[];
  readonly request: { readonly id: number; readonly kind: bosses.InterferenceKind; readonly subjectPersonId: number | null; readonly date: WorldDate } | null;
  readonly answers: readonly bosses.MeetingAnswer[];
  readonly responses: readonly bosses.InterferenceResponse[];
  /** The learned page: labels from what he has done, each with the incidents behind it (L5.1.1). */
  readonly learned: readonly bosses.PageLabel[];
  readonly history: readonly OfficeHistoryRow[];
}

/** The office for the screen, or null when the user has no head chair with a boss above it. */
export function ownerOfficeView(world: LiveWorld): OwnerOfficeView | null {
  const chair = userHeadChair(world);
  if (!chair) return null;
  const s = ownerOfficeOf(world);
  const p = s.profiles[String(chair.bossPersonId)];
  const cadence = p ? bosses.meetingCadence(p) : 'monthly';
  const period = cadence === 'weekly' ? 1 : MONTH_WEEKS;
  const nowIx = weekIndexOf(world);
  const nextIx = s.lastMeetingWeek === null ? nowIx : s.lastMeetingWeek + period;
  const m = s.meeting && s.meeting.bossPersonId === chair.bossPersonId ? s.meeting : null;
  const r = s.request && s.request.bossPersonId === chair.bossPersonId ? s.request : null;
  return {
    bossPersonId: chair.bossPersonId, bossKind: chair.kind, cadence, nextMeetingWeek: world.week + Math.max(0, nextIx - nowIx),
    standing: bosses.readStanding(bossRecord(world, chair.bossPersonId), {
      unreturnedGrants: unreturnedGrants(world, chair.teamId), lastAnswers: [], coachRefusals: s.coachRefusals, resultsVsExpectation: resultsVsExpectation(world, chair.teamId),
    }),
    meeting: m ? { id: m.id, date: m.date, review: m.review === true, ask: m.ask ?? null, items: m.items.map((it) => ({ itemId: it.id, kind: it.kind, gameId: it.gameId, ref: it.ref, answer: m.answers[String(it.id)] ?? null })) } : null,
    asks: askOptions(world, chair.teamId), unreturnedGrants: unreturnedGrants(world, chair.teamId),
    promises: (s.promises ?? []).filter((x) => x.bossPersonId === chair.bossPersonId),
    seasonRequests: s.history.filter((h) => h.date.seasonYear === world.date.seasonYear && (h.kind === 'request' || h.kind === 'response')),
    request: r ? { id: r.id, kind: r.kind, subjectPersonId: r.subjectPersonId, date: r.date } : null,
    answers: bosses.MEETING_ANSWERS, responses: bosses.INTERFERENCE_RESPONSES,
    learned: bosses.learnedLabels(s.incidents, dayOf(world.date)),
    history: [...s.history].reverse(),
  };
}
