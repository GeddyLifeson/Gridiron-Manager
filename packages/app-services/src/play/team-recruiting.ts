// The recruiting board in a college career (T4, O7.5.1): the world's recruiting state (world `recruitingOf`), the
// context of the world's last recruiting day for the user's program (RecruitingDesk `lastDay`), and the user's rights
// from his seat. The board's acts are queued on the recruiting desk and taken on the world's next recruiting
// Wednesday, before prospects decide, as every program's acts are (CY-14 to CY-16). A grade is the user's own
// board entry and is written at once.
//
// Decisions (DECISIONS.md RB-01 to RB-03):
// RB-01 The board needs a recruiting day's context (rule set by day, calendar, program facts): it reads the world's
//       last one for the user's program, kept by the desk and not saved. Before the first recruiting day after a
//       start or a load the board is empty.
// RB-02 Rights from T4.4.1: the assigned recruiter decides the contacts (the user from rung 4), the head coach decides
//       offers. Head coach: every verb is his. Rung 4 and up: evaluate, contact and visit are his, offer and plan are
//       suggestions. Below rung 4: everything is a suggestion (T4 intro: lower rungs support recruiting).
// RB-03 Withdraw, committable changes and the queue tab are T4.4.4 head-coach acts the desk does not take yet; the
//       board shows them and the host leaves them alone.
// RB-04 The Area tab (gap 3) reads the world's area map for the user's program (the world step keeps it planned each
//       week). Moving a piece follows the plan right: the head coach moves it at once; anyone else gets a request
//       back, which is filed in the head coach's inbox on the recruiting desk and answered on the next recruiting
//       day (RB-05, recruiting-desk.ts).
import { recruiting as rec } from '@gm/league';
import { recruiting as wrec, type loop } from '@gm/world';
import { buildRecruitingAreasView, buildRecruitingBoardView, type RecruitingAreasView, type RecruitingBoardView, type RecruitingVerb, type RightButton } from '../read-models/recruiting/index.ts';
import { assignArea, type AreaOutcome } from '../commands/recruiting/index.ts';
import type { CareerYear } from './career-year.ts';
import { headCoachOf } from './team-roster-moves.ts';

type LiveWorld = loop.LiveWorld;

/** Rung from which the user recruits himself (T4.4.1: the assigned recruiter, from rung 4). */
const RECRUITER_RUNG = 4;

/** The user's rights on the board (RB-02). */
export function recruitingRights(w: LiveWorld, teamId: number, userPersonId: number | null): Partial<Record<RecruitingVerb, RightButton>> {
  const head = headCoachOf(w, teamId);
  if (userPersonId === null || head === null || head === userPersonId) return { evaluate: 'do_it', contact: 'do_it', visit: 'do_it', offer: 'do_it', plan: 'do_it' };
  let rung = 0;
  for (const j of w.jobs.values()) if (j.teamId === teamId && j.holderPersonId === userPersonId) rung = Math.max(rung, j.rung);
  const own: RightButton = rung >= RECRUITER_RUNG ? 'do_it' : 'suggest';
  return { evaluate: own, contact: own, visit: own, offer: 'suggest', plan: 'suggest' };
}

function personName(w: LiveWorld, id: number): string {
  const p = w.people.get(id) as { name?: { first?: string; last?: string; suffix?: string | null } } | undefined;
  return [p?.name?.first, p?.name?.last, p?.name?.suffix].filter((x) => !!x).join(' ') || `#${id}`;
}

/** The user's compliance role (L8 actor roles) from his chair: head coach, a coordinator's chair, else a position coach. */
function partyRole(w: LiveWorld, teamId: number, personId: number, head: number | null): 'head_coach' | 'coordinator' | 'position_coach' {
  if (personId === head) return 'head_coach';
  for (const j of w.jobs.values()) if (j.teamId === teamId && j.holderPersonId === personId && /coordinator/.test(j.catalogueId)) return 'coordinator';
  return 'position_coach';
}

export interface SeatRecruitingArgs {
  readonly year: CareerYear;
  readonly teamId: number;
  readonly userPersonId: number | null;
}

export interface BoardFilter { readonly position?: string | null; readonly region?: string | null; readonly source?: string | null }

/** The board for the user's program, or null before the world's first recruiting day (RB-01). */
export function seatRecruitingView(a: SeatRecruitingArgs, list: 'board' | 'pool', filter: BoardFilter = {}): RecruitingBoardView | null {
  const last = a.year.recruiting.lastDay;
  if (!last) return null;
  const w = a.year.world;
  const head = headCoachOf(w, a.teamId);
  const staffId = a.userPersonId ?? head ?? 0;
  return buildRecruitingBoardView({
    state: wrec.recruitingOf(w).state, ctx: last.ctx, teamId: a.teamId, staffId,
    party: { personId: staffId, role: partyRole(w, a.teamId, staffId, head), teamId: a.teamId, origin: 'user' },
    day: last.day, classYear: last.classYear, rights: recruitingRights(w, a.teamId, a.userPersonId),
    names: { person: (id) => personName(w, id), team: (id) => (w.teams.find((t) => t.id === id) as { name?: string } | undefined)?.name ?? `#${id}` },
    list, filter,
    area: userRegions(a),
  });
}

/** The states the user's own area pieces cover, or null when he has none (the board's area panel then lists every state). */
function userRegions(a: SeatRecruitingArgs): string[] | null {
  const staffId = a.userPersonId ?? headCoachOf(a.year.world, a.teamId);
  const pieces = staffId === null ? [] : wrec.recruitingOf(a.year.world).state.areas?.[a.teamId]?.[staffId] ?? [];
  return pieces.length ? [...new Set(pieces.map((k) => rec.parsePiece(k).region))].sort() : null;
}

/** The Area tab for the user's program (RB-04), or null before the world's first recruiting day (RB-01). */
export function seatRecruitingAreasView(a: SeatRecruitingArgs): RecruitingAreasView | null {
  const last = a.year.recruiting.lastDay;
  if (!last) return null;
  const w = a.year.world;
  const staffId = a.userPersonId ?? headCoachOf(w, a.teamId) ?? 0;
  return buildRecruitingAreasView({
    state: wrec.recruitingOf(w).state, ctx: last.ctx, teamId: a.teamId, staffId, classYear: last.classYear,
    rights: recruitingRights(w, a.teamId, a.userPersonId),
    names: { person: (id) => personName(w, id), team: (id) => (w.teams.find((t) => t.id === id) as { name?: string } | undefined)?.name ?? `#${id}` },
    requests: a.year.recruiting.areaRequests,
  });
}

/** Moves area pieces to an assistant by the user's plan right (RB-04); a suggestion goes to the head coach's inbox (RB-05). */
export function seatAssignArea(a: SeatRecruitingArgs, toStaffId: number, pieces: readonly string[]): AreaOutcome {
  const w = a.year.world;
  const staffId = a.userPersonId ?? headCoachOf(w, a.teamId) ?? 0;
  const out = assignArea({ state: wrec.recruitingOf(w).state, teamId: a.teamId, staffId, day: w.date.dayIndex, rights: recruitingRights(w, a.teamId, a.userPersonId) }, toStaffId, pieces);
  if (out.ok && out.kind === 'request') a.year.recruiting.fileAreaRequest({ teamId: a.teamId, askedBy: out.request.askedBy, toStaffId, pieces: out.request.pieces, day: out.request.day });
  return out;
}

export type SeatRecruitingIntent =
  | { readonly kind: 'act'; readonly act: string; readonly prospectId: number; readonly goAhead: boolean }
  | { readonly kind: 'film'; readonly prospectId: number; readonly look: 'first_pass_film' | 'full_film' }
  | { readonly kind: 'offer'; readonly prospectId: number; readonly committable: boolean }
  | { readonly kind: 'grade'; readonly prospectId: number; readonly grade: number };

const ACT_KINDS = new Set(['call', 'message', 'contact_off_campus', 'home_visit', 'contact_on_campus', 'evaluation', 'camp']);

/** Queues a board act on the desk (taken on the next recruiting day). Returns false when the intent is not taken (RB-03). */
export function seatRecruitingIntent(a: SeatRecruitingArgs, i: SeatRecruitingIntent): boolean {
  const desk = a.year.recruiting;
  const rights = recruitingRights(a.year.world, a.teamId, a.userPersonId);
  const staff = a.userPersonId === null ? {} : { staffId: a.userPersonId };
  switch (i.kind) {
    case 'act':
      if (i.act === 'unofficial_visit') { if (rights.visit !== 'do_it') return false; desk.queueAct({ type: 'unofficial_visit', prospectId: i.prospectId, goAhead: i.goAhead, ...staff }); return true; }
      if (!ACT_KINDS.has(i.act) || rights.contact !== 'do_it') return false;
      desk.queueAct({ type: 'act', kind: i.act as 'call', prospectId: i.prospectId, goAhead: i.goAhead, ...staff });
      return true;
    case 'film':
      if (rights.evaluate !== 'do_it') return false;
      desk.queueAct({ type: 'look', kind: i.look, prospectId: i.prospectId });
      return true;
    case 'offer':
      if (rights.offer !== 'do_it') return false;
      desk.queueAct({ type: 'offer', prospectId: i.prospectId, committable: i.committable });
      return true;
    case 'grade': {
      // MA-48: only a prospect someone on the staff has watched carries a grade (commands/recruiting `setUserGrade`).
      const state = wrec.recruitingOf(a.year.world).state;
      if (rights.evaluate !== 'do_it' || !state.boards[a.teamId]?.grades[i.prospectId]) return false;
      rec.setUserGrade(state, a.teamId, i.prospectId, i.grade);
      return true;
    }
  }
}

