// The user's staff work week as screens read it (S3.1.1 week screen; S3.3.1 to S3.4.2 forms; O7.3.1 seats below
// coordinator). Plain views over the staff work desk: the open week's task list with due slots, hours and whether
// each is handed in; the blank form of one task (answers held back, S3.3.1 rule 6); the last graded week by
// product (accuracy only, never the right answer for each play). Commands hand work in through the desk.
//
// Forms here cover the film desk's paper: tag rows (breakdown, cards, drawings, practice charts),
// the opponent tendency report and the self-scout flags. Duties done on another screen (practice video, signals, reels, snap grades,
// game-day advice, teaching plans) list their tool and are handed in there.
import { ladder } from '@gm/career';
import { handIn, staffWorkState, userForm, userTasks, type HandInResult, type StaffWeekContext } from './staff-work-desk.ts';

export type StaffFormKind = 'rows' | 'tendency' | 'self_scout' | 'elsewhere';

export interface StaffTaskRow {
  readonly dutyId: string;
  readonly title: string;
  readonly kind: string;
  /** Screen that does the work (S3.1.1 tool column). */
  readonly tool: string;
  readonly ownership: string;
  /** Due slot as the week screen shows it ("G-4 08:00"), or null. */
  readonly due: string | null;
  readonly hours: number;
  readonly handedIn: boolean;
  readonly form: StaffFormKind;
}

export interface StaffGradeRow {
  readonly dutyId: string;
  readonly title: string;
  /** Grade 0 to 100, or null while the boss or the outcome is still to come. */
  readonly grade: number | null;
  readonly truth: number | null;
  readonly boss: number | null;
  readonly pending: 'boss' | 'outcome' | null;
  readonly late: boolean;
  readonly used: boolean | 'boss_decides';
  readonly hours: number;
}

export interface StaffWorkView {
  readonly season: number;
  readonly worldWeek: number;
  readonly seatId: number;
  readonly tasks: readonly StaffTaskRow[];
  /** Hours of the tasks he owns this week (E7: charged into his planned week). */
  readonly hours: number;
  readonly last: { readonly season: number; readonly worldWeek: number; readonly hours: number; readonly products: readonly StaffGradeRow[] } | null;
}

/** The blank form of one task, ready for a screen (fields in the order the tag row lists them). */
export type StaffFormView =
  | { readonly kind: 'rows'; readonly dutyId: string; readonly title: string; readonly fields: readonly string[]; readonly rows: readonly ladder.AnswerRow[]; readonly choices: Readonly<Record<string, readonly string[]>>; readonly saved: readonly ladder.AnswerRow[] | null }
  | { readonly kind: 'tendency'; readonly dutyId: string; readonly title: string; readonly sample: number; readonly keys: readonly string[]; readonly saved: readonly ladder.Finding[] | null }
  | { readonly kind: 'self_scout'; readonly dutyId: string; readonly title: string; readonly keys: readonly string[]; readonly saved: readonly string[] | null };

export type StaffWorkCommand =
  | { readonly kind: 'hand_in_rows'; readonly dutyId: string; readonly answers: readonly ladder.AnswerRow[] }
  | { readonly kind: 'hand_in_findings'; readonly dutyId: string; readonly findings: readonly ladder.Finding[] }
  | { readonly kind: 'hand_in_flags'; readonly dutyId: string; readonly keys: readonly string[] };

const ROW_KINDS: ReadonlySet<string> = new Set(['tagging', 'cards', 'drawings', 'chart']);
const formOf = (kind: string): StaffFormKind => (ROW_KINDS.has(kind) ? 'rows' : kind === 'tendency' ? 'tendency' : kind === 'self_scout' ? 'self_scout' : 'elsewhere');
const TITLE = new Map(ladder.DUTIES.duties.map((d) => [d.id, d.title] as const));

/** The open week's task list and the last graded week, or null when he holds no seat with duties this week. */
export function staffWorkView(ctx: StaffWeekContext): StaffWorkView | null {
  const mine = userTasks(ctx);
  const st = staffWorkState(ctx.world);
  if (!mine || !st.open) return null;
  const tasks = mine.tasks.map((t): StaffTaskRow => ({
    dutyId: t.dutyId, title: t.title, kind: t.kind, tool: t.tool, ownership: t.ownership,
    due: t.due ? `${t.due.day} ${t.due.time}` : null, hours: t.hours, handedIn: t.dutyId in st.handedIn,
    form: t.ownership === 'observe' ? 'elsewhere' : formOf(t.kind),
  }));
  const w = st.userWeeks.length > 0 ? st.userWeeks[st.userWeeks.length - 1]! : null;
  const last = w ? {
    season: w.season, worldWeek: w.worldWeek, hours: w.hours,
    products: w.products.map((p): StaffGradeRow => ({
      dutyId: p.dutyId, title: TITLE.get(p.dutyId) ?? p.dutyId, grade: p.grade, truth: p.truthScore, boss: p.bossScore, pending: p.pending, late: p.late, used: p.used, hours: p.hours,
    })),
  } : null;
  const hours = tasks.filter((t) => t.ownership !== 'observe').reduce((n, t) => n + t.hours, 0);
  return { season: st.open.season, worldWeek: st.open.worldWeek, seatId: mine.seatId, tasks, hours, last };
}

/** The blank form of one of his tasks with what he handed in so far, or null for a duty done on another screen. */
export function staffFormView(ctx: StaffWeekContext, dutyId: string): StaffFormView | null {
  const form = userForm(ctx, dutyId);
  if (!form) return null;
  const title = TITLE.get(dutyId) ?? dutyId;
  const sub = staffWorkState(ctx.world).handedIn[dutyId];
  switch (form.kind) {
    case 'rows': {
      const fields = form.rows.length > 0 ? Object.keys(form.rows[0]!) : [];
      return { kind: 'rows', dutyId, title, fields, rows: form.rows, choices: form.choices, saved: sub?.kind === 'rows' ? sub.answers : null };
    }
    case 'tendency': return { kind: 'tendency', dutyId, title, sample: form.sample, keys: form.keys, saved: sub?.kind === 'findings' ? sub.findings : null };
    case 'self_scout': return { kind: 'self_scout', dutyId, title, keys: form.keys, saved: sub?.kind === 'flags' ? sub.keys : null };
    default: return null;
  }
}

/** Rows left wholly blank count as missed (S3.3.1 rule 5: untagged plays). */
const missedOf = (answers: readonly ladder.AnswerRow[]): number => answers.filter((r) => Object.values(r).every((x) => x === null || x === '')).length;
const clean = (r: ladder.AnswerRow): ladder.AnswerRow => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x === '' ? null : x]));

/** Hands one task's work in through the desk. A later hand-in of the same task replaces the earlier one. */
export function staffWorkCommand(ctx: StaffWeekContext, c: StaffWorkCommand): HandInResult {
  switch (c.kind) {
    case 'hand_in_rows': {
      const answers = c.answers.map(clean);
      return handIn(ctx, c.dutyId, { kind: 'rows', answers, missed: missedOf(answers) });
    }
    case 'hand_in_findings': return handIn(ctx, c.dutyId, { kind: 'findings', findings: c.findings });
    case 'hand_in_flags': return handIn(ctx, c.dutyId, { kind: 'flags', keys: c.keys });
  }
}
