// The parts of the draft circuit read model (app-services play/draft-circuit `circuitScreenView`) this screen
// shows, and the intents it sends back. Declared here because app-ui reads app-services through its entry point.
import TEXT from './text.json';

const STRINGS: Record<string, string> = (TEXT as { strings: Record<string, string> }).strings;
export const dcTextIds = (): string[] => Object.keys(STRINGS);
/** The string for an id with `{slot}` filled; an unknown id shows itself so a gap is visible. */
export function dt(id: string, slots: Record<string, string | number> = {}): string {
  const s = STRINGS[id];
  if (s === undefined) return id;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in slots ? String(slots[k]) : m));
}

export interface CircuitProDayUi { id: string; school: string; daysOut: number; prospects: number; mine: number; attendedBy: readonly number[] }
export interface CircuitProspectUi {
  personId: number; name: string; position: string; school: string | null; mine: boolean; proDayDaysOut: number | null;
  fortyS: number | null; watchedByMe: boolean; staffGrade: string | null; myGrade: number | null; visited: boolean; local: boolean;
  notes: readonly string[]; mental: readonly { attribute: string; text: string }[];
}
export interface CircuitUi {
  season: number;
  proDays: readonly CircuitProDayUi[];
  busyDays: readonly number[];
  visitsUsed: number; visitsMax: number;
  window: { proDayFirst: number; proDayLast: number; visitDeadline: number };
  prospects: readonly CircuitProspectUi[];
  nextWorkoutDay: number | null; nextVisitDay: number | null;
  lines: readonly string[]; linesPerInterview: number; defaultLines: readonly string[];
  scale: { min: number; max: number; step: number };
}

export type CircuitIntent =
  | { kind: 'pro_day'; proDayId: string }
  | { kind: 'workout'; personId: number; daysOut: number }
  | { kind: 'visit'; personId: number; daysOut: number; lines: readonly string[] }
  | { kind: 'grade'; personId: number; value: number | null };
