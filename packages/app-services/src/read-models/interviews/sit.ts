// The user's own job applications over the running save (coach.interview; E2.3.3, E2.4.3, S6.4.1). He
// applies for a chair the world holds for him (world turnover `applyForJob`); once shortlisted he sits the
// interview here: the panel's view questions (no right answer, judged on fit) and the graded work from the
// job's own tools. His answers wait in the save (career.interview) until he submits; then they go to the
// world, which runs the search with him in the room on its next pass and writes back offered or not.
import { interviews, positions } from '@gm/career';
import { turnover, type loop } from '@gm/world';
import { ROOM_TASKS, chairContext, chairRules, markSheet, workSheet, type SheetContext, type WorkSheet } from './work.ts';
import type { TeachingRules } from '../../teaching/rules.ts';
import { applySitAction, buildSitView, NEW_SIT, sitApplicant, type ActResult, type SitAction, type SitState, type SitView, type StaffPlanView, type UiOpening } from './model.ts';

type LiveWorld = loop.LiveWorld;

/** Save key of his answers in progress, by chair. */
export const SIT_KEY = 'career.interview';
/** Save key of his graded interview work: by chair, then task id, 0..1 (Marlon 2026-11-26 14:52: knowledge work stays graded). */
export const GRADES_KEY = 'career.interview.grades';

/** One item of a graded session in a job tool: a film tag, a protection look, a clock problem, a board answer. */
export interface GradedItem { readonly correct: boolean }

/**
 * A task's grade from the items he answered in the job's own tool: the share he got right. A task needs
 * at least `minItems` answers to count (a one-item session is not a grade); fewer gives null.
 */
export function gradeFromItems(items: readonly GradedItem[], minItems = 3): number | null {
  if (items.length < minItems) return null;
  return items.filter((x) => x.correct).length / items.length;
}

/** His recorded grades for one chair, by task id. */
export function savedGrades(world: LiveWorld, seatId: number): Readonly<Record<string, number>> {
  return ((world.systemState.get(GRADES_KEY) as Record<string, Record<string, number>> | undefined) ?? {})[String(seatId)] ?? {};
}

export interface SitHostOptions {
  readonly catalogue?: positions.Catalogue;
  /** His graded results 0..1 by task id for one chair, from the job's own tools. Unfinished work scores 0. */
  grades?(seatId: number): Readonly<Record<string, number>>;
  /** The school's rule view for a team's games (default: its competition's rule set). */
  rules?(teamId: number): TeachingRules | null;
}

export type GradeResult = { readonly ok: true; readonly grade: number } | { readonly ok: false; readonly key: string };

export interface SitHost {
  /** Apply for a held chair; the panel shortlists on the next pass. */
  apply(seatId: number): { readonly ok: true } | { readonly ok: false; readonly key: string };
  /** The interview the screen shows: the one he is in, else the latest answered. */
  view(): SitView | null;
  act(a: SitAction): ActResult<SitState>;
  /** Take or turn down an offer; he moves on the next pass. */
  answerOffer(accept: boolean): { readonly ok: true } | { readonly ok: false; readonly key: string };
  /**
   * A job tool reports a finished graded session for one task of the interview he is in. The grade is the
   * share right (`gradeFromItems`); it is kept in the save and goes in with his interview. One grade per
   * task: the first finished session stands, as in a real room.
   */
  recordTask(taskId: string, items: readonly GradedItem[]): GradeResult;
  /** The in-room sheet for a task of the interview he is in (clock situations, protection and coverage board work), or null. */
  work(taskId: string): WorkSheet | null;
  /** Hand in his answers to an in-room sheet (item order; null = left blank). Marked and recorded once. */
  handIn(taskId: string, answers: readonly (boolean | null)[]): GradeResult;
  /** Head chair interview: name the coaches he would bring, in chair order (the staff plan form's order). */
  nameStaff(personIds: readonly number[]): { readonly ok: true } | { readonly ok: false; readonly key: string };
}

const SHOWN: ReadonlySet<turnover.ApplicationStage> = new Set(['interview', 'submitted', 'offered', 'not_offered', 'accepted', 'declined']);
const RANK: Readonly<Record<string, number>> = { interview: 0, offered: 1, submitted: 2, accepted: 3, declined: 4, not_offered: 5 };

export function sitHost(world: LiveWorld, opts: SitHostOptions = {}): SitHost {
  const cat = opts.catalogue ?? positions.CATALOGUE;
  const personName = (id: number): string => { const p = world.people.get(id); return p?.name ? `${p.name.first} ${p.name.last}` : ''; };
  const teamName = (id: number): string => world.teams.find((t) => t.id === id)?.identity?.name ?? '';
  const titleOf = (catalogueId: string): string => (cat.jobs.some((r) => r.id === catalogueId) ? cat.job(catalogueId).title : '');
  const states = (): Readonly<Record<string, SitState>> => (world.systemState.get(SIT_KEY) as Record<string, SitState> | undefined) ?? {};
  const current = (): turnover.UserApplication | null => {
    const apps = turnover.userJobsOf(world).applications.filter((a) => SHOWN.has(a.stage) && a.opening !== null);
    return [...apps].sort((a, b) => (RANK[a.stage] ?? 9) - (RANK[b.stage] ?? 9) || b.season - a.season || a.seatId - b.seatId)[0] ?? null;
  };
  const stateOf = (a: turnover.UserApplication): SitState => {
    const s = states()[String(a.seatId)] ?? NEW_SIT;
    return a.stage === 'interview' ? s : { ...s, submitted: true };
  };
  const grades = (a: turnover.UserApplication): Readonly<Record<string, number>> => (a.stage === 'interview' ? { ...savedGrades(world, a.seatId), ...(opts.grades?.(a.seatId) ?? {}) } : a.practical);
  const rulesOf = opts.rules ?? ((teamId: number) => chairRules(world, teamId));
  const sheetFor = (taskId: string): { sheet: WorkSheet; rules: TeachingRules | null; ctx: SheetContext } | null => {
    const a = current();
    if (!a || a.stage !== 'interview' || !a.opening || ROOM_TASKS[taskId] === undefined) return null;
    if (!interviews.PRACTICAL_TASKS[a.opening.group].some((t) => t.id === taskId)) return null;
    if (savedGrades(world, a.seatId)[taskId] !== undefined) return null;
    const rules = rulesOf(a.teamId);
    const ctx = chairContext(world, a.teamId);
    const sheet = workSheet(world, taskId, a.seatId, a.season, rules, ctx);
    return sheet ? { sheet, rules, ctx } : null;
  };
  /** The staff plan form for a head chair interview (E2.4.3), from the world's chairs and his colleagues. */
  const staffPlanOf = (a: turnover.UserApplication): { staffPlan?: StaffPlanView } => {
    const o = turnover.staffPlanOptions(world, a.seatId);
    if (!o) return {};
    const named = a.staffPlan ?? [];
    return {
      staffPlan: {
        chairs: o.chairs.map((c, i) => ({ seatId: c.seatId, title: titleOf(c.catalogueId), namedId: named[i] ?? null, named: named[i] === undefined ? null : personName(named[i]!) })),
        choices: o.choices.map((c) => ({ personId: c.personId, name: personName(c.personId), where: c.teamId === null ? '' : teamName(c.teamId), tie: c.tie })),
        editable: a.stage === 'interview',
      },
    };
  };
  const host: SitHost = {
    apply: (seatId) => turnover.applyForJob(world, seatId),
    view: () => {
      const a = current();
      if (!a || !a.opening) return null;
      const job = world.jobs.get(a.seatId);
      const opening: UiOpening = { title: job ? titleOf(job.catalogueId) : '', team: teamName(a.teamId), date: String(a.season), group: a.opening.group };
      const outcome = a.stage === 'offered' || a.stage === 'accepted' ? 'offered' : a.stage === 'not_offered' ? 'not_offered' : null;
      return buildSitView({ opening, panel: a.panel.map(personName), slate: a.slate, grades: grades(a), state: stateOf(a), outcome, ...staffPlanOf(a) });
    },
    act: (x) => {
      const a = current();
      if (!a || a.stage !== 'interview') return { ok: false, key: 'interview.none' };
      const r = applySitAction(a.slate, stateOf(a), x);
      if (!r.ok) return r;
      world.systemState.set(SIT_KEY, { ...states(), [String(a.seatId)]: r.state });
      if (r.state.submitted) {
        const s = sitApplicant(r.state, grades(a));
        const w = turnover.submitInterview(world, a.seatId, s.answers, s.practical);
        if (!w.ok) return w;
      }
      return r;
    },
    answerOffer: (accept) => {
      const a = current();
      if (!a || a.stage !== 'offered') return { ok: false, key: 'apply.no_offer' };
      return turnover.answerJobOffer(world, a.seatId, accept);
    },
    recordTask: (taskId, items) => {
      const a = current();
      if (!a || a.stage !== 'interview' || !a.opening) return { ok: false, key: 'interview.none' };
      if (!interviews.PRACTICAL_TASKS[a.opening.group].some((t) => t.id === taskId)) return { ok: false, key: 'interview.no_task' };
      if (savedGrades(world, a.seatId)[taskId] !== undefined) return { ok: false, key: 'interview.task_done' };
      const g = gradeFromItems(items);
      if (g === null) return { ok: false, key: 'interview.too_few' };
      const all = (world.systemState.get(GRADES_KEY) as Record<string, Record<string, number>> | undefined) ?? {};
      world.systemState.set(GRADES_KEY, { ...all, [String(a.seatId)]: { ...savedGrades(world, a.seatId), [taskId]: g } });
      return { ok: true, grade: g };
    },
    nameStaff: (personIds) => {
      const a = current();
      if (!a || a.stage !== 'interview') return { ok: false, key: 'interview.none' };
      return turnover.nameStaffPlan(world, a.seatId, personIds);
    },
    work: (taskId) => sheetFor(taskId)?.sheet ?? null,
    handIn: (taskId, answers) => {
      const w = sheetFor(taskId);
      if (!w) return { ok: false, key: 'interview.no_task' };
      return host.recordTask(taskId, markSheet(w.sheet, w.rules, answers, w.ctx));
    },
  };
  return host;
}
