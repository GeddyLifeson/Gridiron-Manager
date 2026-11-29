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
// OO-5 complying records the request and its memories; the lineup or staff change itself is the user's own act.
import { stream } from '@gm/engine-core';
import { bosses, players } from '@gm/career';
import type { loop } from '@gm/world';
import type { WorldDate } from '@gm/schema';
import { RELATIONSHIPS_KEY, recordOf, relationshipStore } from '../relationships/index.ts';
import { decisionLogOf } from './decision-store.ts';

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

export type ItemKind = 'fourth_down' | 'loss';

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
  readonly kind: 'answer' | 'skipped' | 'request' | 'response' | 'signal';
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
}

const EMPTY: OwnerOfficeState = { version: 1, profiles: {}, meeting: null, request: null, lastMeetingWeek: null, nextId: 1, incidents: [], history: [], coachRefusals: 0 };

export function ownerOfficeOf(world: LiveWorld): OwnerOfficeState {
  return (world.systemState.get(OWNER_OFFICE_KEY) as OwnerOfficeState | undefined) ?? EMPTY;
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
    return roster[st.int(0, roster.length - 1)]!;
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
  const refusal = response === 'refuse_with_reasons' || response === 'refuse_flatly' || response === 'ask_to_stay_away';
  if (refusal) next = { ...next, coachRefusals: next.coachRefusals + 1 };
  return pushHistory(next, { date: world.date, kind: 'response', key: response, because: `${r.kind} (interest ${r.interest})` });
}

/** The user responds to the open request (L5.1.3). Throws with no open request. */
export function respondToOwner(world: LiveWorld, response: bosses.InterferenceResponse): void {
  const s = ownerOfficeOf(world);
  if (!s.request) throw new Error('owner office: no request is open');
  if (!bosses.INTERFERENCE_RESPONSES.includes(response)) throw new Error(`owner office: unknown response ${response}`);
  save(world, respond(world, s, s.profiles[String(s.request.bossPersonId)]!, response));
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
  readonly meeting: { readonly id: number; readonly date: WorldDate; readonly items: readonly { readonly itemId: number; readonly kind: ItemKind; readonly gameId: number; readonly ref: string; readonly answer: bosses.MeetingAnswer | null }[] } | null;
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
      unreturnedGrants: 0, lastAnswers: [], coachRefusals: s.coachRefusals, resultsVsExpectation: resultsVsExpectation(world, chair.teamId),
    }),
    meeting: m ? { id: m.id, date: m.date, items: m.items.map((it) => ({ itemId: it.id, kind: it.kind, gameId: it.gameId, ref: it.ref, answer: m.answers[String(it.id)] ?? null })) } : null,
    request: r ? { id: r.id, kind: r.kind, subjectPersonId: r.subjectPersonId, date: r.date } : null,
    answers: bosses.MEETING_ANSWERS, responses: bosses.INTERFERENCE_RESPONSES,
    learned: bosses.learnedLabels(s.incidents, dayOf(world.date)),
    history: [...s.history].reverse(),
  };
}
