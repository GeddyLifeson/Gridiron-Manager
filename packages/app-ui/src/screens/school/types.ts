// Coaching school data as the screen draws it (G-94, N5). Same shapes as app-services
// src/teaching/views.ts and drills.ts; app-ui imports only the app-services entry point, so the shapes are
// written here too until the integrator re-exports them (CR-G94-1).

export type LessonState = 'not_started' | 'attempted' | 'passed' | 'mastered';
export type CourseState = 'not_started' | 'in_progress' | 'passed';
export type DrillKind = 'call_speed' | 'recognition' | 'clock' | 'protection';
export type Improvement = 'pending' | 'improved' | 'not_yet';

export interface MapLesson {
  id: string; title: string; minutes: number; level: 'pro' | 'college' | 'both'; state: LessonState;
  prerequisites: string[]; gradable: boolean; flaggedTerms: { id: string; status: string }[]; otherLevel: boolean;
}
export interface MapCourse { id: string; order: number; title: string; state: CourseState; lessons: MapLesson[] }
export interface CurriculumMap { courses: MapCourse[]; passed: number; mastered: number; total: number }

export interface Accuracy { key: string; n: number; correct: number; share: number }
export interface DrillsData {
  callSpeed: { session: number; median: number; worst: number }[];
  recognition: { byFamily: Accuracy[]; mostMissed: string | null };
  protection: Accuracy[];
  clock: Accuracy[];
}

export interface WorkOnCard {
  bucket: string; decisionType: string; games: number; decisions: number;
  chosen: Record<string, number>; modelFavoured: Record<string, number>; costPerGame: number; lesson: string | null; drill: DrillKind | null;
}
export interface DevelopmentEntry { card: WorkOnCard; shownAfterGame: number; status: Improvement }
export interface DutyOffer { duty: string; lessons: string[]; drills: DrillKind[] }
export interface DevelopmentPage { patterns: DevelopmentEntry[]; offers: DutyOffer[] }

/** A kneel-down card (N5.3.3), the same shape as app-services play `KneelProblem`. */
export interface KneelCard {
  id: string; level: 'pro' | 'college'; clockS: number; down: 1 | 2 | 3 | 4; opponentTimeouts: number; pastTwoMinute: boolean; timeoutsPerHalf: number;
}
export interface KneelAnswer { canKneelOut: boolean; kneels: number }
export interface KneelStepRow { down: number; clockAtSnap: number; clockAfterPlay: number; stop: 'none' | 'timeout' | 'two_minute' | 'expired'; clockAtNextSnap: number }
/** The last answered card with its worked answer (play `ClockReview`). */
export interface KneelReview {
  problem: KneelCard; answer: KneelAnswer; correct: boolean;
  plan: { canKneelOut: boolean; kneels: number; clockLeftS: number; steps: KneelStepRow[] };
}
/** The kneel drill: the next card and the last review. */
export interface KneelDrill { card: KneelCard; last: KneelReview | null }

/** A call-speed rep (N5.3.1), the same shape as app-services play `CallCard`. */
export interface CallSituation { drive: number; play: number; quarter: number; clockS: number; down: 1 | 2 | 3 | 4; distance: number; toGoal: number; scoreDiff: number; newDrive: boolean }
export interface CallCard {
  id: string; situation: CallSituation; windowS: number; rep: number; reps: number; radio: boolean;
  boxes: { id: string; title: string; entries: { id: string; label: string; spokenTenths: number }[] }[];
}
export interface CallAnswer { boxId: string; entryId: string; seconds: number }
/** The last graded rep (play `CallReview`). */
export interface CallReview {
  card: CallCard; label: string; seconds: number; deadline: number; late: boolean; correctSection: boolean; sectionTitle: string | null;
  gainedYd: number; result: 'gain' | 'incomplete' | 'touchdown' | 'turnover' | 'fourth_down';
  session: { median: number; worst: number; late: number; correctShare: number } | null;
}
/** The call-speed drill: the next rep (null when the call sheet has no offense calls) and the last review. */
export interface CallDrill { card: CallCard | null; last: CallReview | null }

export interface SchoolData { map: CurriculumMap; drills: DrillsData; development: DevelopmentPage; current: WorkOnCard | null; kneel?: KneelDrill; call?: CallDrill }

export const SCHOOL_TABS = ['lessons', 'drills', 'development'] as const;
export type SchoolTab = (typeof SCHOOL_TABS)[number];
