<<<<<<< HEAD
import { crisis } from '@gm/career';
import { turnover } from '@gm/world';

/**
 * Event types every app world registers: the roster turnover's and the coach turnover's (E4, K7), and the
 * crisis engine's (L9.1, written by the career's locker room). A world
 * is created and unpacked with the same list (loop/transfer.ts), so every create and unpack site reads it.
 * Kept apart from binding.ts so the main-thread client can read it without the world content.
 */
export const WORLD_EVENT_TYPES = [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES, ...crisis.CRISIS_EVENT_TYPES];
=======
import { people, portal, records, turnover } from '@gm/world';

/**
 * Event types every app world registers: the roster and coach turnover's (E4, K7), the record book's
 * (X3, X2.2.2), the people systems' (X5 to X7) and the transfer portal's (T6). A world is created and unpacked
 * with the same list (loop/transfer.ts), so every create and unpack site reads it. Registering a type changes
 * nothing until a bound step writes it. Kept apart from binding.ts so the main-thread client can read it
 * without the world content.
 */
const BASE = [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES, ...records.RECORDS_EVENT_TYPES, ...portal.PORTAL_EVENT_TYPES];
export const WORLD_EVENT_TYPES = [...BASE, ...people.peopleEventTypes(BASE.map((t) => t.id))];

/** The log options every app world is created and unpacked with: its event types and the X4 notability score. */
export function worldLogInput(): { readonly eventTypes: typeof WORLD_EVENT_TYPES; readonly notabilityOf: ReturnType<typeof records.worldNotability> } {
  return { eventTypes: WORLD_EVENT_TYPES, notabilityOf: records.worldNotability() };
}
>>>>>>> origin/claude/project-thread-v4hoya
