// The coaching school in a career (G-94, N5; screens.json `school.lessons`, `school.drills`). The user's own school
// records live in the world's system state (`career.school`), so they ride in the career save until the school save
// table lands (CR-G94-1); the read model builds the screen from them. Nothing here grants a career benefit (N5.1.1
// rule 4): what the user gains is what he now knows.
//
// What a record holds today: lessons opened and the A4.5 terms they showed (CR-G94-1 "term-seen counts"). No
// scenario pack is solved yet (teaching README), so no lesson attempt can be scored and every lesson stays
// "not started" on the map; opening one is recorded, never counted as an attempt.
import type { loop } from '@gm/world';
import { buildSchoolView, emptySchoolInput, type SchoolView } from '../read-models/school/model.ts';
import { CURRICULUM, lessonById } from '../teaching/index.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key of the user's school records. */
export const SCHOOL_KEY = 'career.school';

/** Sorted [id, count] pairs (plain data for the world hash and the save). */
export interface SchoolStore {
  readonly opened: readonly (readonly [string, number])[];
  readonly termsSeen: readonly (readonly [string, number])[];
}

export function schoolStoreOf(w: LiveWorld): SchoolStore {
  return (w.systemState.get(SCHOOL_KEY) as SchoolStore | undefined) ?? { opened: [], termsSeen: [] };
}

const bump = (rows: readonly (readonly [string, number])[], ids: readonly string[]): (readonly [string, number])[] => {
  const m = new Map(rows);
  for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
};

export function seatSchoolView(personId: number, level: 'pro' | 'college'): SchoolView {
  return buildSchoolView(emptySchoolInput(personId, level));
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
  w.systemState.set(SCHOOL_KEY, { opened: bump(s.opened, [lessonId]), termsSeen: bump(s.termsSeen, lesson.terms) } satisfies SchoolStore);
  return { firstTerm: lesson.terms[0] ?? null };
}
