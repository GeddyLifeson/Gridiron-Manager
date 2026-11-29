// T4.4.1 interest, relationships and the staff read; T4.4.2 the people around the prospect.
// True interest is hidden: fit between what the prospect and his circle want and what the school is,
// shifted by relationships with the main recruiter, the head coach's involvement, and the impression
// visits and offers leave. A staff learns only from evidence events, written as words with a basis.
import unitsJson from './data/units.json' with { type: 'json' };
import { clamp, key2, powInt, type FitScores, type RecruitingContext } from './context.ts';
import { P } from './params.ts';
import { circleTouches, edgeEpoch, edgeStamp, edgesDecayed, edgesFrom, edgesTouched, findEdge, findTie, noteEdge } from './indexes.ts';
import { tieOf, tiesOfProspect } from './limits.ts';
import {
  PREFERENCE_KEYS, STANDING_WORDS,
  type ActionKind, type Board, type CircleMember, type CircleRead, type Edge, type Evidence, type EvidenceKind, type InfluenceWord,
  type PreferenceKey, type Prospect, type RecruitingState, type SchoolTie, type StaffRead, type StandingWord,
} from './types.ts';

const SCALE = unitsJson.scaleMax;

export function edgeOf(state: RecruitingState, fromId: number, toId: number): number {
  return findEdge(state, fromId, toId)?.strength ?? 0;
}

export function bumpEdge(state: RecruitingState, fromId: number, toId: number, delta: number, day: number): void {
  let e = findEdge(state, fromId, toId);
  if (!e) {
    e = { fromId, toId, strength: 0, lastDay: day };
    state.edges[key2(fromId, toId)] = e;
    noteEdge(state, e);
  }
  e.strength = clamp(e.strength + delta, 0, SCALE);
  e.lastDay = day;
  edgesTouched(state, fromId, toId);
}

/**
 * The position coach who also recruits a prospect, when he is someone other than the main recruiter and the
 * head coach (fact F-recruiting-area-0002), or null. The relationship term reads the stronger of his and the
 * main recruiter's edges to each member of the circle: no new weight, the circle simply knows two coaches.
 */
export function secondRecruiterOf(ctx: RecruitingContext, teamId: number, position: Prospect['position'], rec: number | null): number | null {
  const pc = ctx.programs.positionCoachOf?.(teamId, position) ?? null;
  return pc === null || pc === rec || pc === ctx.programs.program(teamId).headCoachId ? null : pc;
}

/** Score of one preference at one school for one member of the circle, 0 to 1 (T4.1.1 preferences). */
export function preferenceScore(state: RecruitingState, ctx: RecruitingContext, p: Prospect, teamId: number, m: CircleMember, key: PreferenceKey): number {
  const prog = ctx.programs.program(teamId);
  switch (key) {
    case 'distance': return p.region === prog.region ? 1 : P('fit.distanceAway');
    case 'playingTime': return clamp(ctx.programs.opportunity(teamId, p.position), 0, 1);
    case 'prestige': return clamp(prog.prestige / SCALE, 0, 1);
    case 'academics': return clamp(prog.academics / SCALE, 0, 1);
    case 'money': return clamp(prog.money / SCALE, 0, 1);
    case 'schemeFit': return clamp(ctx.programs.schemeFit(teamId, p.personId), 0, 1);
    case 'favourite': return p.favouriteTeamId === teamId ? 1 : 0;
    case 'relationship': {
      const t = state.ties[key2(p.personId, teamId)];
      const rec = t?.recruiterId ?? null;
      const second = secondRecruiterOf(ctx, teamId, p.position, rec);
      const edge = Math.max(rec === null ? 0 : edgeOf(state, rec, m.memberId), second === null ? 0 : edgeOf(state, second, m.memberId)) / SCALE;
      const hc = edgeOf(state, prog.headCoachId, m.memberId) / SCALE;
      return clamp(edge + P('fit.headCoachEdgeShare') * hc + P('fit.hcInvolvementWeight') * (t?.hcInvolvement ?? 0), 0, 1);
    }
  }
}

const FIT_HC_EDGE_SHARE = P('fit.headCoachEdgeShare');
const FIT_HC_INVOLVEMENT = P('fit.hcInvolvementWeight');
const FIT_DISTANCE_AWAY = P('fit.distanceAway');
const INTEREST_FIT_WEIGHT = P('interest.fitWeight');

/**
 * Fit of a school for the whole circle, weighted by true influence (T4.4.2 rule 1). 0 to 1. The same sum as
 * `preferenceScore` over every member and key, in the same order; only the relationship score differs
 * between members, so the others are worked out once.
 */
export function fitOf(state: RecruitingState, ctx: RecruitingContext, p: Prospect, teamId: number, tie: SchoolTie | undefined = findTie(state, p.personId, teamId)): number {
  const prog = ctx.programs.program(teamId);
  let f = tie && ctx.memo ? ctx.memo.scores.get(tie) : undefined;
  if (!f) {
    f = factScores(ctx, p, teamId);
    if (tie && ctx.memo) ctx.memo.scores.set(tie, f);
  }
  const { distance, playingTime, prestige, academics, money, schemeFit, favourite } = f;
  const rec = tie?.recruiterId ?? null;
  const recEdges = rec === null ? undefined : edgesFrom(state, rec);
  const second = secondRecruiterOf(ctx, teamId, p.position, rec);
  const secondEdges = second === null ? undefined : edgesFrom(state, second);
  const hcEdges = edgesFrom(state, prog.headCoachId);
  const involvement = FIT_HC_INVOLVEMENT * (tie?.hcInvolvement ?? 0);
  let fit = 0;
  for (const m of p.circle) {
    const recEdge = recEdges?.get(m.memberId)?.strength ?? 0;
    const secondEdge = secondEdges?.get(m.memberId)?.strength ?? 0;
    const edge = (secondEdge > recEdge ? secondEdge : recEdge) / SCALE;
    const hc = (hcEdges?.get(m.memberId)?.strength ?? 0) / SCALE;
    const relationship = clamp(edge + FIT_HC_EDGE_SHARE * hc + involvement, 0, 1);
    const w = m.prefs;
    // PREFERENCE_KEYS order: the sum must add in the order `preferenceScore` is listed in.
    let s = 0;
    s += w.distance * distance;
    s += w.playingTime * playingTime;
    s += w.prestige * prestige;
    s += w.relationship * relationship;
    s += w.academics * academics;
    s += w.money * money;
    s += w.schemeFit * schemeFit;
    s += w.favourite * favourite;
    fit += m.influence * s;
  }
  return fit;
}

function factScores(ctx: RecruitingContext, p: Prospect, teamId: number): FitScores {
  const prog = ctx.programs.program(teamId);
  return {
    distance: p.region === prog.region ? 1 : FIT_DISTANCE_AWAY,
    playingTime: clamp(ctx.programs.opportunity(teamId, p.position), 0, 1),
    prestige: clamp(prog.prestige / SCALE, 0, 1),
    academics: clamp(prog.academics / SCALE, 0, 1),
    money: clamp(prog.money / SCALE, 0, 1),
    schemeFit: clamp(ctx.programs.schemeFit(teamId, p.personId), 0, 1),
    favourite: p.favouriteTeamId === teamId ? 1 : 0,
  };
}

/**
 * True interest of one prospect in one school. Inside a week (`ctx.memo`) the value is kept by tie and used
 * again only when everything it was worked out from is unchanged: the tie's impression, recruiter and head
 * coach involvement, and every edge starting at that recruiter or that head coach (their stamps). Program
 * facts stand still for the life of the memo.
 */
function interestOf(state: RecruitingState, ctx: RecruitingContext, p: Prospect, teamId: number, t: SchoolTie | undefined): number {
  const memo = ctx.memo;
  if (!t || !memo) return clamp(SCALE * (INTEREST_FIT_WEIGHT * fitOf(state, ctx, p, teamId, t) + (t?.impression ?? 0)), 0, SCALE);
  const c = memo.interest.get(t);
  if (c && c.impression === t.impression && c.recruiterId === t.recruiterId && c.hcInvolvement === t.hcInvolvement
    && c.headCoachStamp === edgeStamp(state, c.headCoachId) && (c.recruiterId === null || c.recruiterStamp === edgeStamp(state, c.recruiterId))
    && (c.secondId === null || c.secondStamp === edgeStamp(state, c.secondId))) return c.value;
  const headCoachId = ctx.programs.program(teamId).headCoachId;
  const secondId = secondRecruiterOf(ctx, teamId, p.position, t.recruiterId);
  const value = clamp(SCALE * (INTEREST_FIT_WEIGHT * fitOf(state, ctx, p, teamId, t) + t.impression), 0, SCALE);
  const row = {
    impression: t.impression, recruiterId: t.recruiterId, hcInvolvement: t.hcInvolvement, headCoachId,
    recruiterStamp: t.recruiterId === null ? 0 : edgeStamp(state, t.recruiterId), headCoachStamp: edgeStamp(state, headCoachId),
    secondId, secondStamp: secondId === null ? 0 : edgeStamp(state, secondId), value,
  };
  if (c) Object.assign(c, row); else memo.interest.set(t, row);
  return value;
}

/** True interest, 0 to 100 (ProspectTeamState.interest). Truth: never shown (K9.1.1). */
export function trueInterest(state: RecruitingState, ctx: RecruitingContext, prospectId: number, teamId: number): number {
  const p = state.prospects[prospectId];
  if (!p) return 0;
  return interestOf(state, ctx, p, teamId, findTie(state, prospectId, teamId));
}

export type InterestRow = { teamId: number; interest: number };

/** Schools that have touched the prospect this cycle (a tie exists), with true interest, best first. */
export function interestTable(state: RecruitingState, ctx: RecruitingContext, prospectId: number): InterestRow[] {
  const out: InterestRow[] = [];
  const p = state.prospects[prospectId];
  for (const t of tiesOfProspect(state, prospectId)) out.push({ teamId: t.teamId, interest: p ? interestOf(state, ctx, p, t.teamId, t) : 0 });
  return out.sort((a, b) => b.interest - a.interest || a.teamId - b.teamId);
}

/** The first two rows of `interestTable` and one school's row, without building and sorting the whole table. */
interface TableTop { readonly first: InterestRow | null; readonly second: InterestRow | null; readonly ours: InterestRow | null; readonly oursFirst: boolean }

/** True when row a sorts before row b in `interestTable` (interest high first, then team id low first). */
const before = (a: InterestRow, b: InterestRow): boolean => a.interest > b.interest || (a.interest === b.interest && a.teamId < b.teamId);

function topOfTable(state: RecruitingState, ctx: RecruitingContext, prospectId: number, teamId: number): TableTop {
  const p = state.prospects[prospectId];
  if (p && ctx.memo) return topFromTable(tableOf(state, ctx, ctx.memo, p), teamId);
  let first: InterestRow | null = null, second: InterestRow | null = null, ours: InterestRow | null = null;
  for (const t of tiesOfProspect(state, prospectId)) {
    const row = { teamId: t.teamId, interest: p ? interestOf(state, ctx, p, t.teamId, t) : 0 };
    if (ours === null && row.teamId === teamId) ours = row;
    if (first === null || before(row, first)) { second = first; first = row; }
    else if (second === null || before(row, second)) second = row;
  }
  return { first, second, ours, oursFirst: ours !== null && ours === first };
}

/**
 * One prospect's interest table inside a week (`ctx.memo`): every tie's interest, kept with what it was
 * worked out from, so a contact re-works only the schools whose inputs moved. A tie's interest reads its
 * impression, recruiter and head coach involvement (copied here and compared), the edges from its
 * recruiter and head coach into the prospect's circle (`circleTouches` names who moved one since the
 * epoch began), and program facts, which stand still for the life of the memo. Derived data: the values
 * are the ones `interestOf` gives, so no result changes.
 */
interface InterestTableCache {
  list: readonly SchoolTie[]; epoch: number; seen: number; n: number;
  impression: number[]; recruiterId: (number | null)[]; hcInvolvement: number[]; headCoachId: number[]; secondId: (number | null)[]; value: number[];
}
const TABLES = new WeakMap<object, Map<number, InterestTableCache>>();

function tableOf(state: RecruitingState, ctx: RecruitingContext, memo: object, p: Prospect): InterestTableCache {
  let byProspect = TABLES.get(memo);
  if (!byProspect) { byProspect = new Map(); TABLES.set(memo, byProspect); }
  const list = tiesOfProspect(state, p.personId);
  const epoch = edgeEpoch(state);
  const touches = circleTouches(state, p.personId);
  let c = byProspect.get(p.personId);
  if (!c || c.list !== list || c.epoch !== epoch || c.seen > touches.length) {
    c = { list, epoch, seen: touches.length, n: 0, impression: [], recruiterId: [], hcInvolvement: [], headCoachId: [], secondId: [], value: [] };
    byProspect.set(p.personId, c);
  }
  const moved = c.seen < touches.length ? new Set(touches.slice(c.seen)) : null;
  c.seen = touches.length;
  for (let i = 0; i < list.length; i++) {
    const t = list[i]!;
    if (i < c.n && t.impression === c.impression[i] && t.recruiterId === c.recruiterId[i] && t.hcInvolvement === c.hcInvolvement[i]
      && (moved === null || (!moved.has(c.headCoachId[i]!) && (t.recruiterId === null || !moved.has(t.recruiterId))
        && (c.secondId[i] === null || !moved.has(c.secondId[i]!))))) continue;
    c.impression[i] = t.impression; c.recruiterId[i] = t.recruiterId; c.hcInvolvement[i] = t.hcInvolvement;
    c.headCoachId[i] = ctx.programs.program(t.teamId).headCoachId;
    c.secondId[i] = secondRecruiterOf(ctx, t.teamId, p.position, t.recruiterId);
    c.value[i] = interestOf(state, ctx, p, t.teamId, t);
  }
  c.n = list.length;
  return c;
}

function topFromTable(c: InterestTableCache, teamId: number): TableTop {
  let f = -1, s = -1, o = -1;
  const v = c.value, list = c.list;
  const ahead = (a: number, b: number): boolean => v[a]! > v[b]! || (v[a] === v[b] && list[a]!.teamId < list[b]!.teamId);
  for (let i = 0; i < c.n; i++) {
    if (o < 0 && list[i]!.teamId === teamId) o = i;
    if (f < 0 || ahead(i, f)) { s = f; f = i; }
    else if (s < 0 || ahead(i, s)) s = i;
  }
  const row = (i: number): InterestRow | null => (i < 0 ? null : { teamId: list[i]!.teamId, interest: v[i]! });
  const first = row(f), second = row(s);
  const ours = o < 0 ? null : o === f ? first : o === s ? second : row(o);
  return { first, second, ours, oursFirst: o >= 0 && o === f };
}

/** `trueStanding` from the top of the table: the same words by the same gaps. */
function standingFromTop(top: TableTop): StandingWord {
  if (top.ours === null) return 'no_real_chance';
  const lead = top.first!.interest;
  const ours = top.ours.interest;
  if (top.oursFirst) {
    const second = top.second?.interest ?? 0;
    return ours - second >= P('word.leadGap') ? 'we_lead' : 'top_group';
  }
  const gap = lead - ours;
  return gap <= P('word.topGap') ? 'top_group' : gap <= P('word.mixGap') ? 'in_the_mix' : gap <= P('word.trailGap') ? 'trailing' : 'no_real_chance';
}

/** Where a school truly stands, in the staff's words (T4.4.1). Used to draw evidence, never shown. */
export function trueStanding(state: RecruitingState, ctx: RecruitingContext, prospectId: number, teamId: number, table: readonly InterestRow[] = interestTable(state, ctx, prospectId)): StandingWord {
  const i = table.findIndex((r) => r.teamId === teamId);
  if (i < 0) return 'no_real_chance';
  const lead = table[0]!.interest;
  const ours = table[i]!.interest;
  if (i === 0) {
    const second = table[1]?.interest ?? 0;
    return ours - second >= P('word.leadGap') ? 'we_lead' : 'top_group';
  }
  const gap = lead - ours;
  return gap <= P('word.topGap') ? 'top_group' : gap <= P('word.mixGap') ? 'in_the_mix' : gap <= P('word.trailGap') ? 'trailing' : 'no_real_chance';
}

function shift(word: StandingWord, steps: number): StandingWord {
  if (word === 'unknown') return word;
  const i = clamp(STANDING_WORDS.indexOf(word) + steps, 0, STANDING_WORDS.length - 1);
  return STANDING_WORDS[i]!;
}

export function emptyBoard(teamId: number, boardLine: number): Board {
  return { teamId, grades: {}, reads: {}, circles: {}, firmness: {}, academics: {}, boardLine, queue: [], builtClasses: [] };
}

export function boardOf(state: RecruitingState, teamId: number): Board {
  let b = state.boards[teamId];
  if (!b) { b = emptyBoard(teamId, P('board.defaultLine')); state.boards[teamId] = b; }
  return b;
}

function readOf(board: Board, prospectId: number): StaffRead {
  let r = board.reads[prospectId];
  if (!r) { r = { prospectId, teamId: board.teamId, standing: 'unknown', reasons: [], rivals: [], basis: null, asOf: null, evidence: [] }; board.reads[prospectId] = r; }
  return r;
}

/** Add one evidence event and rebuild the read from evidence only (T4.4.1 rules; acceptance 3). */
export function addEvidence(state: RecruitingState, teamId: number, prospectId: number, ev: Evidence): void {
  const r = readOf(boardOf(state, teamId), prospectId);
  r.evidence.push(ev);
  // The log keeps the newest events only: every line of the read carries its own basis and date (T4.4.1).
  if (r.evidence.length > P('read.evidenceKept')) r.evidence.splice(0, r.evidence.length - P('read.evidenceKept'));
  if (ev.signal !== null) { r.standing = ev.signal; r.basis = { kind: ev.kind, day: ev.day }; r.asOf = ev.day; }
  if (ev.reason) {
    r.reasons = r.reasons.filter((x) => x.key !== ev.reason!.key);
    r.reasons.push({ key: ev.reason.key, positive: ev.reason.positive, basis: ev.kind, day: ev.day });
  }
  // Rivals: the schools last named, newest last, a short list as a staff keeps it (bounds the saved state).
  if (ev.rivalTeamId !== null) {
    const i = r.rivals.findIndex((x) => x.teamId === ev.rivalTeamId);
    if (i >= 0) r.rivals.splice(i, 1);
    r.rivals.push({ teamId: ev.rivalTeamId, basis: ev.kind, day: ev.day });
    if (r.rivals.length > P('read.rivalsKept')) r.rivals.splice(0, r.rivals.length - P('read.rivalsKept'));
  }
}

/**
 * What a person in the circle says in a contact (T4.4.1): our standing as he tells it. How openly he
 * speaks depends on his openness and how well he knows the recruiter; a pleaser tells every school what
 * it wants to hear. An AI staff member writing the read adds his own judgement error (K2 evaluation).
 */
export function statement(state: RecruitingState, ctx: RecruitingContext, prospectId: number, teamId: number, listenerId: number, speakerId: number, kind: EvidenceKind, day: number, aiJudgementError: number): Evidence {
  const p = state.prospects[prospectId]!;
  const r = ctx.rng(['read', prospectId, teamId, listenerId, day, speakerId]);
  // Nothing between here and the rival below changes interest, so one look serves both.
  const top = topOfTable(state, ctx, prospectId, teamId);
  const truth = standingFromTop(top);
  const familiarity = edgeOf(state, listenerId, speakerId) / SCALE;
  const openness = speakerId === prospectId ? p.openness : P('read.circleOpenness');
  const honest = r.chance(clamp(openness * (P('read.opennessFloor') + (1 - P('read.opennessFloor')) * familiarity), 0, 1));
  let word = truth;
  if (!honest) word = p.pleaser && speakerId === prospectId ? shift(truth, -1) : shift(truth, r.chance(P('half')) ? 1 : -1);
  if (aiJudgementError > 0 && r.chance(aiJudgementError)) word = shift(word, r.chance(P('half')) ? 1 : -1);
  // A reason and a rival, when he says them.
  let reason: Evidence['reason'] = null;
  let rival: number | null = null;
  const member = p.circle.find((m) => m.memberId === speakerId) ?? p.circle[0]!;
  if (r.chance(P('read.reasonShare'))) {
    const top = prefsInOrder(member)[r.int(0, 1)]!;
    reason = { key: top, positive: preferenceScore(state, ctx, p, teamId, member, top) >= P('half') };
  }
  if (r.chance(openness * P('read.rivalShare'))) {
    const leader = top.first !== null && top.first.teamId !== teamId ? top.first : top.second;
    if (leader) rival = leader.teamId;
  }
  return { kind, day, byStaffId: listenerId, signal: word, rivalTeamId: rival, reason };
}

/** A member's preference keys, the one he weighs most first. His weights never change, so the order is kept. */
const PREF_ORDER = new WeakMap<CircleMember, readonly PreferenceKey[]>();
function prefsInOrder(m: CircleMember): readonly PreferenceKey[] {
  let o = PREF_ORDER.get(m);
  if (!o) { o = [...PREFERENCE_KEYS].sort((a, b) => m.prefs[b] - m.prefs[a]); PREF_ORDER.set(m, o); }
  return o;
}

/** Influence in words from evidence (T4.4.2); a trusting high school coach gives an honest picture. */
export function readInfluence(state: RecruitingState, ctx: RecruitingContext, p: Prospect, m: CircleMember, listenerId: number, day: number, honest: boolean): CircleRead {
  const r = ctx.rng(['circle', p.personId, m.memberId, listenerId, day]);
  const words: InfluenceWord[] = ['decides', 'strong_say', 'some_say', 'little_say'];
  let i = m.influence >= P('circle.decidesLine') ? 0 : m.influence >= P('circle.strongLine') ? words.indexOf('strong_say') : m.influence >= P('circle.someLine') ? words.indexOf('some_say') : words.indexOf('little_say');
  if (!honest && r.chance(P('circle.misreadShare'))) i = clamp(i + (r.chance(P('half')) ? 1 : -1), 0, words.length - 1);
  const cares = prefsInOrder(m).slice(0, Math.round(P('circle.caresShown')));
  return { memberId: m.memberId, relation: m.relation, influence: words[i]!, caresAbout: cares, basis: 'family_says', asOf: day };
}

/** Effect sizes of a contact on relationships and impression (T4.4.1), before weekly diminishing returns. */
export function contactGains(kind: ActionKind): { edge: number; impression: number } {
  switch (kind) {
    case 'call': return { edge: P('edge.call'), impression: P('impression.call') };
    case 'message': return { edge: P('edge.message'), impression: P('impression.message') };
    case 'contact_off_campus': case 'contact_on_campus': return { edge: P('edge.inPerson'), impression: P('impression.inPerson') };
    case 'home_visit': return { edge: P('edge.homeVisit'), impression: P('impression.homeVisit') };
    case 'unofficial_visit': return { edge: P('edge.inPerson'), impression: P('impression.unofficialVisit') };
    case 'camp': return { edge: P('edge.camp'), impression: P('impression.camp') };
    case 'evaluation': case 'official_visit': return { edge: 0, impression: 0 };
  }
}

/** Apply a contact's normal effect: relationships, impression, head coach involvement, evidence (T4.4.1, T4.4.2). */
export function applyContact(
  state: RecruitingState, ctx: RecruitingContext,
  act: { kind: ActionKind; teamId: number; staffId: number; prospectId: number; day: number; withMemberId?: number | undefined },
  opts: { reach: number; aiJudgementError: number },
): void {
  const p = state.prospects[act.prospectId];
  if (!p) return;
  const t = tieOf(state, act.prospectId, act.teamId);
  if (t.recruiterId === null && act.staffId !== ctx.programs.program(act.teamId).headCoachId) t.recruiterId = act.staffId;
  const g = contactGains(act.kind);
  // contactsThisWeek already counts this act (recordUsage ran first): the k-th contact gets decay^(k-1).
  const dim = powInt(P('contact.weeklyDecay'), Math.max(0, t.contactsThisWeek - 1));
  const isHc = ctx.programs.program(act.teamId).headCoachId === act.staffId;
  const hcMult = isHc ? P('contact.headCoachMultiplier') : 1;
  const targets = act.kind === 'home_visit' ? p.circle.filter((m) => m.relation !== 'hs_coach').map((m) => m.memberId)
    : [act.withMemberId ?? act.prospectId];
  for (const id of targets) bumpEdge(state, act.staffId, id, g.edge * dim * opts.reach * hcMult, act.day);
  t.impression = clamp(t.impression + g.impression * dim * opts.reach * hcMult, P('impression.floor'), P('impression.cap'));
  if (isHc && act.kind !== 'message') t.hcInvolvement = clamp(t.hcInvolvement + P('contact.hcInvolvementStep'), 0, 1);
  if (act.kind === 'evaluation') return;
  // Evidence: what was said in the contact, by whom.
  const speaker = act.withMemberId ?? act.prospectId;
  const member = p.circle.find((m) => m.memberId === speaker);
  const kind: EvidenceKind = member?.relation === 'hs_coach' ? 'hs_coach_says' : member && member.relation !== 'self' ? 'family_says' : isHc ? 'said_to_head_coach' : 'said_to_recruiter';
  addEvidence(state, act.teamId, act.prospectId, statement(state, ctx, act.prospectId, act.teamId, act.staffId, speaker, kind, act.day, opts.aiJudgementError));
  // The circle fills as contacts reveal it (T4.4.2): those met, and who decides as the coach tells it.
  const board = boardOf(state, act.teamId);
  const known = board.circles[act.prospectId] ?? [];
  const met = act.kind === 'home_visit' ? p.circle.filter((m) => m.relation !== 'hs_coach') : member ? [member] : [];
  const trusting = member?.relation === 'hs_coach' && edgeOf(state, act.staffId, member.memberId) >= P('circle.hsCoachTrustLine');
  const reveal = trusting ? p.circle : met;
  for (const m of reveal) {
    const read = readInfluence(state, ctx, p, m, act.staffId, act.day, trusting);
    const i = known.findIndex((x) => x.memberId === m.memberId);
    if (i >= 0) known[i] = read; else known.push(read);
  }
  board.circles[act.prospectId] = known;
}

/** Weekly decay of impression and of edges with no contact (T4.4.1 "firmness decays if contact lapses"). */
export function decayWeek(state: RecruitingState): void {
  for (const t of Object.values(state.ties)) t.impression *= P('impression.weeklyRetain');
  for (const e of Object.values(state.edges)) e.strength *= P('edge.weeklyRetain');
  edgesDecayed(state);
}

/** The prospect's circle as the staff knows it. Empty for a staff that has made no contact (T4.4.2 acceptance 3). */
export function circleRead(state: RecruitingState, teamId: number, prospectId: number): readonly CircleRead[] {
  return state.boards[teamId]?.circles[prospectId] ?? [];
}
