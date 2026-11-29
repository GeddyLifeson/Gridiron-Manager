// The user's side of a staff week (S3.1.1 week screen, S3.3.1 rules 1 and 5): the duties on his week screen
// become tasks with a due slot and an hour cost; each task shows him a blank form (never the answers); what he
// hands in is graded like anyone's; a task he does not hand in by the end of the week counts as not done, and
// the staff uses an AI colleague's work in its place (S3.3.1 rule 5: "an AI staff member finishes them").
// Nothing here raises a value on the coach (E9.1.3): a grade describes one product.
import type { DutyDef, Ownership, WeekDay } from './duties.ts';
import type { AnswerRow, FieldRow } from './grading.ts';
import type { DutyAssignment } from './ownership.ts';
import type { DutyTask, Submission, Worker } from './perform.ts';
import { clamp, param } from './params.ts';

/** One task on the user's week screen. */
export interface WorkTask {
  readonly dutyId: string;
  readonly title: string;
  readonly kind: DutyDef['kind'];
  /** Screen that does the work (S3.1.1 tool column; O7 owns the screens). */
  readonly tool: string;
  readonly ownership: Ownership;
  readonly due: { readonly day: WeekDay; readonly time: string } | null;
  readonly hours: number;
  readonly grader: DutyDef['grader'];
}

export const workTask = (a: DutyAssignment): WorkTask => ({
  dutyId: a.duty.id, title: a.duty.title, kind: a.duty.kind, tool: a.duty.tool, ownership: a.ownership, due: a.duty.due, hours: a.duty.hoursEst, grader: a.duty.grader,
});

/** Situation fields of a tag row (S3.3.1 rule 1: prefilled only from the prefill rung up, with a junior's errors). */
export const SITUATION_FIELDS: readonly string[] = ['down', 'distance', 'hash', 'zone'];

/** What the user sees of a task: the work to do, with the answers held back. */
export type WorkForm =
  | { readonly kind: 'rows'; readonly rows: readonly AnswerRow[]; readonly choices: Readonly<Record<string, readonly string[]>> }
  | { readonly kind: 'tendency'; readonly sample: number; readonly keys: readonly string[] }
  | { readonly kind: 'self_scout'; readonly keys: readonly string[] }
  | { readonly kind: 'count'; readonly items: number }
  | { readonly kind: 'none' };

/** Distinct values of each field across the task, sorted: the tag vocabulary the form offers. */
function choicesOf(rows: readonly FieldRow[]): Record<string, string[]> {
  const out: Record<string, Set<string>> = {};
  for (const r of rows) for (const [f, x] of Object.entries(r)) (out[f] ??= new Set()).add(x);
  return Object.fromEntries(Object.entries(out).map(([f, s]) => [f, [...s].sort()]));
}

/**
 * The blank form of a task. Tag rows show every field empty; at or above the prefill rung the situation fields come
 * filled in (as the junior typed them: the caller passes `prefill` with his errors, or the truth when there is no
 * junior). Report forms list the situation cells he may claim, never their shares.
 */
export function blankForm(task: DutyTask, rung: number | null, prefill?: (row: FieldRow, i: number) => AnswerRow): WorkForm {
  switch (task.kind) {
    case 'chart': case 'tagging': case 'cards': case 'drawings': {
      const fill = (rung ?? 0) >= param('film.situationPrefillRung');
      const rows = task.rows.map((r, i): AnswerRow => {
        const given = fill ? (prefill ? prefill(r, i) : r) : {};
        return Object.fromEntries(Object.keys(r).map((f) => [f, fill && SITUATION_FIELDS.includes(f) ? given[f] ?? null : null]));
      });
      return { kind: 'rows', rows, choices: choicesOf(task.rows) };
    }
    case 'video': return { kind: 'rows', rows: task.periods.map((r) => Object.fromEntries(Object.keys(r).map((f) => [f, null]))), choices: choicesOf(task.periods) };
    case 'tendency': return { kind: 'tendency', sample: task.sample, keys: task.truth.map((t) => t.key).sort() };
    case 'self_scout': return { kind: 'self_scout', keys: task.truth.map((t) => t.key).sort() };
    case 'signal': return { kind: 'count', items: task.calls };
    case 'reel': return { kind: 'count', items: task.clips };
    case 'snap_grades': return { kind: 'count', items: task.snaps.length };
    case 'advice': return { kind: 'count', items: task.decisions.length };
    default: return { kind: 'none' };
  }
}

/** The product of a task not handed in: nothing on the page (every rep missed, no findings, nothing filmed). */
export function notDone(task: DutyTask): Submission {
  switch (task.kind) {
    case 'chart': case 'tagging': case 'cards': case 'drawings':
      return { kind: 'rows', answers: task.rows.map((r) => Object.fromEntries(Object.keys(r).map((f) => [f, null]))), missed: task.rows.length };
    case 'signal': return { kind: 'signal', reps: Array.from({ length: task.calls }, () => ({ correct: false, delaySeconds: 2 * param('signal.windowSeconds') })) };
    case 'video': return { kind: 'video', filmed: task.periods.map(() => false), labels: task.periods.map(() => ({})) };
    case 'scout_team': return { kind: 'scout_team', alignment: 0 };
    case 'tendency': return { kind: 'findings', findings: [] };
    case 'self_scout': return { kind: 'flags', keys: [] };
    case 'reel': return { kind: 'reel', matches: Array.from({ length: task.clips }, () => false) };
    case 'advice': return { kind: 'advice', picks: task.decisions.map((o) => o.length - 1) };
    case 'snap_grades': return { kind: 'snaps', marks: [] };
    case 'drills': case 'meeting': return { kind: 'teaching', checks: 'default_plan' };
    case 'plan': return { kind: 'plan', choices: [] };
  }
}

const SUBMISSION_FOR: Readonly<Record<DutyTask['kind'], Submission['kind']>> = {
  chart: 'rows', tagging: 'rows', cards: 'rows', drawings: 'rows', signal: 'signal', video: 'video', scout_team: 'scout_team',
  tendency: 'findings', self_scout: 'flags', reel: 'reel', advice: 'advice', snap_grades: 'snaps', drills: 'teaching', meeting: 'teaching', plan: 'plan',
};

/** Whether a submission is the right shape for a task (a wrong one is refused at hand-in, never at grading). */
export const fits = (task: DutyTask, sub: Submission): boolean => SUBMISSION_FOR[task.kind] === sub.kind;

/**
 * The user's worker for the week's grading: what he handed in, or the not-done product. `late` collects the duties
 * he did not hand in, so the record can say so.
 */
export function deskWorker(handedIn: ReadonlyMap<string, Submission>, late: string[]): Worker {
  return {
    submit(duty, task, ownership): Submission {
      if (ownership === 'observe') return { kind: 'plan', choices: [] };
      const sub = handedIn.get(duty.id);
      if (sub && fits(task, sub)) return sub;
      late.push(duty.id);
      return notDone(task);
    },
  };
}

/** K6 accuracy of an AI staff member from his hidden K2 evaluation z-score (S3.3.1 AI use). */
export function aiAccuracy(evaluationZ: number): number {
  return clamp(param('ai.accuracyMean') + param('ai.accuracyPerZ') * evaluationZ, param('ai.accuracyMin'), param('ai.accuracyMax'));
}
