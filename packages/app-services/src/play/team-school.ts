// The coaching school in a career (G-94, N5; screens.json `school.lessons`, `school.drills`). The user's own school
// records live in the world's system state (`career.school`), so they ride in the career save until the school save
// table lands (CR-G94-1); the read model builds the screen from them. Nothing here grants a career benefit (N5.1.1
// rule 4): what the user gains is what he now knows.
//
// What a record holds today: lessons opened and the A4.5 terms they showed (CR-G94-1 "term-seen counts"), and the
// answered clock problems (N5.3.3). No scenario pack is solved yet (teaching README), so no lesson attempt can be
// scored and every lesson stays "not started" on the map; opening one is recorded, never counted as an attempt.
// Kneel-down problems are graded: their answer is solved exactly from the save's rule set (N5.3.3 rule 1).
import { stream } from '@gm/engine-core';
import { ruleSetValues } from '@gm/rules-data';
import type { loop } from '@gm/world';
import { buildSchoolView, emptySchoolInput, type ClockResult, type SchoolView } from '../read-models/school/model.ts';
import { kneelOut, teachingRulesFrom, type KneelPlan, type KneelState, type TeachingRules } from '../teaching/index.ts';
import { CURRICULUM, lessonById } from '../teaching/index.ts';
import { param } from '../teaching/params.ts';
import type { CallStore } from './school-call.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key of the user's school records. */
export const SCHOOL_KEY = 'career.school';

/** Sorted [id, count] pairs (plain data for the world hash and the save). */
export interface SchoolStore {
  readonly opened: readonly (readonly [string, number])[];
  readonly termsSeen: readonly (readonly [string, number])[];
  /** Answered clock problems in answer order (N5.3.3). Absent in saves made before the clock drill. */
  readonly clock?: readonly ClockResult[];
  /** The last answered kneel problem with its worked answer, for the review card. */
  readonly lastClock?: ClockReview;
  /** Call-speed drill records (N5.3.1, school-call.ts). Absent in saves made before the drill. */
  readonly call?: CallStore;
}

export function schoolStoreOf(w: LiveWorld): SchoolStore {
  return (w.systemState.get(SCHOOL_KEY) as SchoolStore | undefined) ?? { opened: [], termsSeen: [] };
}

const bump = (rows: readonly (readonly [string, number])[], ids: readonly string[]): (readonly [string, number])[] => {
  const m = new Map(rows);
  for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
};

export function seatSchoolView(w: LiveWorld, personId: number, level: 'pro' | 'college'): SchoolView {
  const st = schoolStoreOf(w);
  return buildSchoolView({ ...emptySchoolInput(personId, level), clock: st.clock ?? [], callSessions: st.call?.sessions ?? [] });
}

// ---------------------------------------------------------------- N5.3.3 kneel-down drill

/** Problem type of the kneel-down card (`ClockResult.type`). */
export const KNEEL_TYPE = 'kneel_out';

export interface KneelProblem extends KneelState {
  readonly id: string;
  readonly type: typeof KNEEL_TYPE;
  readonly level: 'pro' | 'college';
  /** Opponent timeouts the level allows per half (`timeout.per_half`), for the card. */
  readonly timeoutsPerHalf: number;
}

/** The user's answer: whether kneeling runs the clock out and, if it does, in how many kneels. */
export interface KneelAnswer { readonly canKneelOut: boolean; readonly kneels: number }

export interface ClockReview { readonly problem: KneelProblem; readonly answer: KneelAnswer; readonly plan: KneelPlan; readonly correct: boolean }

/** The save's clock rules (rule set keys in teaching RULE_KEYS; never a value of the school's own). */
export function seatTeachingRules(ruleSetId: string): TeachingRules {
  const m = new Map(ruleSetValues(ruleSetId).map((r) => [r.key, r.value] as const));
  return teachingRulesFrom((k) => m.get(k));
}

/**
 * The next kneel-down problem, drawn from the world seed and the number answered so far (same save, same card).
 * Opponent timeouts run 0 to the level's per-half count. Game clock runs from 1 s to one play clock beyond the
 * longest kneel-out the rules allow with no timeouts (4 kneels, 3 run-offs), so both answers come up. Down 1 to 4.
 * The two-minute stop has passed whenever the clock is at or under the stop's reading.
 */
export function seatKneelProblem(w: LiveWorld, level: 'pro' | 'college', rules: TeachingRules): KneelProblem {
  const n = (schoolStoreOf(w).clock ?? []).filter((r) => r.type === KNEEL_TYPE).length;
  const st = stream(w.seed, 'school.kneel', [n]);
  const runOff = Math.max(0, rules.playClockS - param('snapMarginSeconds'));
  const hi = Math.round(4 * param('kneelPlaySeconds') + 3 * runOff + rules.playClockS);
  const clockS = 1 + Math.floor(st.uniform() * hi);
  const down = (1 + Math.floor(st.uniform() * 4)) as 1 | 2 | 3 | 4;
  const opponentTimeouts = Math.floor(st.uniform() * (rules.timeoutsPerHalf + 1));
  return { id: `kneel.${n + 1}`, type: KNEEL_TYPE, level, clockS, down, opponentTimeouts, pastTwoMinute: clockS <= rules.twoMinuteMarkS, timeoutsPerHalf: rules.timeoutsPerHalf };
}

/** Grades the answer against the exact solution and records it (store `clock`, `lastClock`). */
export function answerSeatKneel(w: LiveWorld, level: 'pro' | 'college', rules: TeachingRules, answer: KneelAnswer): ClockReview {
  const problem = seatKneelProblem(w, level, rules);
  const plan = kneelOut(problem, rules);
  const correct = answer.canKneelOut === plan.canKneelOut && (!plan.canKneelOut || answer.kneels === plan.kneels);
  const s = schoolStoreOf(w);
  const review: ClockReview = { problem, answer, plan, correct };
  w.systemState.set(SCHOOL_KEY, { ...s, clock: [...(s.clock ?? []), { problemId: problem.id, type: KNEEL_TYPE, correct }], lastClock: review } satisfies SchoolStore);
  return review;
}

/** How often the user has opened a lesson (0 when never). */
export function lessonOpens(w: LiveWorld, lessonId: string): number {
  return schoolStoreOf(w).opened.find(([id]) => id === lessonId)?.[1] ?? 0;
}

/**
 * Opens a lesson: records the open and the terms it shows. Returns the lesson's first glossary term (the screen
 * opens the glossary on it), or null for an unknown lesson, which records nothing.
 */
export function openSeatLesson(w: LiveWorld, lessonId: string): { readonly firstTerm: string | null } | null {
  const lesson = lessonById(CURRICULUM, lessonId);
  if (!lesson) return null;
  const s = schoolStoreOf(w);
  w.systemState.set(SCHOOL_KEY, { ...s, opened: bump(s.opened, [lessonId]), termsSeen: bump(s.termsSeen, lesson.terms) } satisfies SchoolStore);
  return { firstTerm: lesson.terms[0] ?? null };
}
