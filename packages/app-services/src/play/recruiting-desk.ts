// The user's own recruiting (T4; playtest finding recruiting.no_context:unbound). In a college career the
// user's program is taken out of the world's AI programs (world/recruiting `user` binding) and its acts are
// the ones the user queues here: contacts, calls, messages and camps (league `takeAct`), evaluations
// (`takeLook`), offers (`makeOffer`) and unofficial visits. They are taken on the next recruiting Wednesday
// of the world's weekly pass, with the world's own rule values (world/recruiting `recruitingRules`), before
// prospects decide. A rule-breaking act is refused unless the user chose to go ahead after the warning
// (T4.2.1); then it is taken and its breach goes to the compliance hook like any program's.
//
// Decisions (DECISIONS.md CY-14 to CY-16, ASSUMPTION):
// - Acts with no staff id are taken by the head coach (the user's seat).
// - The user's commitments to non-committable offers are answered by his staff as an AI program would
//   (league `aiAcceptsCommitment`) until the inbox carries the question.
// - An act whose class is not open on its day stays queued for the next recruiting day of its class.
//
// RB-05 (DECISIONS.md): an assistant's suggested area move (commands/recruiting `assignArea`, plan right
// 'suggest') is filed here and answered by the AI head coach on the next recruiting day. The rule uses only
// sourced facts, with no chance or weight: F-recruiting-area-0003 (the head coach assigns the areas, asking
// coaches where they have recruited before) and F-recruiting-area-0007 (areas follow a coach's ties: his
// hometown, where he played, where he coached). A move is accepted when every piece lies in a region the
// assistant who would take it has a tie to (world recruiting/ties.ts: home region, teams he played on, staffs
// he served on), and declined otherwise ("no ties there"). A request for someone no longer on the area map is
// declined ("not on staff").
import { recruiting as rec } from '@gm/league';
import type { recruiting as wrec } from '@gm/world';

export type QueuedAct =
  | { readonly type: 'act'; readonly kind: 'call' | 'message' | 'contact_off_campus' | 'home_visit' | 'contact_on_campus' | 'evaluation' | 'camp'; readonly prospectId: number; readonly staffId?: number; readonly goAhead?: boolean }
  | { readonly type: 'look'; readonly kind: rec.LookKind; readonly prospectId: number }
  | { readonly type: 'offer'; readonly prospectId: number; readonly committable: boolean }
  | { readonly type: 'unofficial_visit'; readonly prospectId: number; readonly staffId?: number; readonly goAhead?: boolean };

export interface ActRecord {
  readonly day: number;
  readonly act: QueuedAct;
  readonly outcome: 'taken' | 'refused' | 'unknown_prospect';
  readonly breaches: readonly string[];
}

/** Why the head coach answered a suggested area move as he did (RB-05). */
export type AreaAnswerReason = 'has_ties' | 'no_ties' | 'not_on_staff';
/** A coach's tie to a region (fact F-recruiting-area-0007). */
export type AreaTieKind = 'home' | 'played' | 'coached';

/** A suggested area move in the head coach's inbox (RB-05). */
export interface AreaRequestRow {
  readonly id: number;
  readonly teamId: number;
  readonly askedBy: number;
  readonly toStaffId: number;
  readonly pieces: readonly string[];
  readonly day: number;
  answer: 'pending' | 'accepted' | 'declined';
  reason: AreaAnswerReason | null;
  answeredDay: number | null;
  /** Who answered: the head coach on that recruiting day. */
  answeredBy: number | null;
  /** On an accepted move, the kinds of tie that covered its pieces (absent in saves made before ties were counted). */
  ties?: AreaTieKind[];
}

export interface RecruitingDeskSave {
  readonly version: 1;
  readonly queue: readonly QueuedAct[];
  readonly log: readonly ActRecord[];
  /** Suggested area moves (RB-05); absent in saves made before the inbox. */
  readonly requests?: readonly AreaRequestRow[];
}

/** Evaluation skill of the user's own look (E9.1.3 case 1: the median evaluator's weight, no stored skill). */
const USER_LOOK_SKILL = 0.5;

export class RecruitingDesk {
  private queue: QueuedAct[] = [];
  private readonly log: ActRecord[] = [];
  private readonly inbox: AreaRequestRow[] = [];
  /**
   * The world's last recruiting day for the user's program (its context and class), for the board screen
   * (RB-01). Not saved: after a load the board waits for the next recruiting Wednesday of the world's pass.
   */
  private last: { readonly ctx: rec.RecruitingContext; readonly hook: rec.ComplianceHook; readonly classYear: number; readonly day: number; readonly programs: readonly rec.ProgramInfo[] } | null = null;

  static restore(save: RecruitingDeskSave): RecruitingDesk {
    if (save.version !== 1) throw new Error(`recruiting desk: save version ${String(save.version)} is not supported`);
    const d = new RecruitingDesk();
    d.queue = [...save.queue];
    d.log.push(...save.log);
    for (const r of save.requests ?? []) d.inbox.push({ ...r, pieces: [...r.pieces] });
    return d;
  }

  /** Queues an act for the next recruiting day. */
  queueAct(a: QueuedAct): void { this.queue.push(a); }
  get queued(): readonly QueuedAct[] { return this.queue; }
  get record(): readonly ActRecord[] { return this.log; }

  /** Files an assistant's suggested area move for the head coach's next recruiting day (RB-05). Returns the row. */
  fileAreaRequest(r: { readonly teamId: number; readonly askedBy: number; readonly toStaffId: number; readonly pieces: readonly string[]; readonly day: number }): AreaRequestRow {
    const id = this.inbox.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    const row: AreaRequestRow = { id, teamId: r.teamId, askedBy: r.askedBy, toStaffId: r.toStaffId, pieces: [...r.pieces], day: r.day, answer: 'pending', reason: null, answeredDay: null, answeredBy: null };
    this.inbox.push(row);
    return row;
  }
  /** Every suggested area move, oldest first (RB-05). */
  get areaRequests(): readonly AreaRequestRow[] { return this.inbox; }
  /** The world's last recruiting day for the user's program, or null before the first one since the start or a load. */
  get lastDay(): { readonly ctx: rec.RecruitingContext; readonly hook: rec.ComplianceHook; readonly classYear: number; readonly day: number; readonly programs: readonly rec.ProgramInfo[] } | null { return this.last; }

  /** The world binding for the user's program: `teamId` is left out of the AI programs and acts through this desk. */
  binding(teamId: number): wrec.UserRecruiting {
    return { teamIds: [teamId], act: (d) => this.takeDay(teamId, d) };
  }

  private takeDay(teamId: number, d: wrec.UserRecruitingDay): void {
    // The newest class open on the day is the one the board shows (two overlap from January to signing day).
    if (!this.last || d.day > this.last.day || d.classYear >= this.last.classYear) this.last = { ctx: d.ctx, hook: d.hook, classYear: d.classYear, day: d.day, programs: d.programs };
    const prog = d.programs.find((p) => p.teamId === teamId);
    if (!prog) return;
    // The head coach names his off-campus recruiters as every program does each week (T4.2.2).
    const max = rec.num(d.ctx.rulesOn(d.day), rec.KEY.offcampusMax) ?? prog.staffIds.length;
    rec.nameRecruiters(d.state, d.ctx, teamId, prog.staffIds.slice(0, max), d.day);
    this.answerAreaRequests(teamId, prog, d);
    const keep: QueuedAct[] = [];
    for (const a of this.queue) {
      const p = d.state.prospects[a.prospectId];
      if (!p) { this.log.push({ day: d.day, act: a, outcome: 'unknown_prospect', breaches: [] }); continue; }
      if (p.classYear !== d.classYear) { keep.push(a); continue; }
      this.take(teamId, prog, a, d);
    }
    this.queue = keep;
  }

  /** The head coach answers the suggested area moves filed since his last recruiting day (RB-05). */
  private answerAreaRequests(teamId: number, prog: rec.ProgramInfo, d: wrec.UserRecruitingDay): void {
    const facts = d.ctx.programs;
    const tiesOf = (staffId: number): readonly { readonly region: string; readonly kind: AreaTieKind }[] => {
      if (facts.tieRegionsOf) return facts.tieRegionsOf(staffId);
      const home = facts.homeRegionOf?.(staffId);
      return home ? [{ region: home, kind: 'home' }] : [];
    };
    for (const r of this.inbox) {
      if (r.answer !== 'pending' || r.teamId !== teamId) continue;
      const map = d.state.areas?.[teamId];
      let reason: AreaAnswerReason;
      const used = new Set<AreaTieKind>();
      if (!map || map[r.toStaffId] === undefined) reason = 'not_on_staff';
      else {
        const ties = tiesOf(r.toStaffId);
        const covered = r.pieces.every((k) => {
          const region = rec.parsePiece(k).region;
          const hit = ties.filter((t) => t.region === region);
          for (const t of hit) used.add(t.kind);
          return hit.length > 0;
        });
        reason = covered ? 'has_ties' : 'no_ties';
      }
      if (reason === 'has_ties') {
        rec.assignPieces(d.state, teamId, r.toStaffId, r.pieces);
        r.ties = (['home', 'played', 'coached'] as const).filter((k) => used.has(k));
      }
      r.answer = reason === 'has_ties' ? 'accepted' : 'declined';
      r.reason = reason;
      r.answeredDay = d.day;
      r.answeredBy = prog.headCoachId;
    }
  }

  private take(teamId: number, prog: rec.ProgramInfo, a: QueuedAct, d: wrec.UserRecruitingDay): void {
    const staffId = ('staffId' in a ? a.staffId : undefined) ?? prog.headCoachId;
    const note = (outcome: ActRecord['outcome'], breaches: readonly rec.Breach[]) =>
      this.log.push({ day: d.day, act: a, outcome, breaches: breaches.map((b) => b.rule) });
    if (a.type === 'look') {
      rec.takeLook(d.state, d.ctx, teamId, a.prospectId, a.kind, d.day, { skill: USER_LOOK_SKILL, competition: 1, byPositionCoach: false });
      note('taken', []);
      return;
    }
    if (a.type === 'offer') {
      rec.makeOffer(d.state, d.ctx, teamId, a.prospectId, d.day, a.committable);
      note('taken', []);
      return;
    }
    if (a.type === 'unofficial_visit') {
      const pre = rec.breachesOf(d.state, d.ctx, { kind: 'unofficial_visit', teamId, staffId, prospectId: a.prospectId, day: d.day });
      if (pre.length > 0 && !a.goAhead) { note('refused', pre); return; }
      const r = rec.hostUnofficialVisit(d.state, d.ctx, d.hook, teamId, staffId, a.prospectId, d.day);
      note('taken', r.breaches);
      return;
    }
    const ref: rec.ActRef = { kind: a.kind, teamId, staffId, prospectId: a.prospectId, day: d.day };
    const pre = rec.breachesOf(d.state, d.ctx, ref);
    if (pre.length > 0 && !a.goAhead) { note('refused', pre); return; }
    const r = rec.takeAct(d.state, d.ctx, d.hook, ref, { breaches: pre });
    note('taken', r.breaches);
  }

  save(): RecruitingDeskSave { return { version: 1, queue: this.queue, log: this.log, requests: this.inbox }; }
}
