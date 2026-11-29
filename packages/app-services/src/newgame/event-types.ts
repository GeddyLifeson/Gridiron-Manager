import { crisis } from '@gm/career';
import { turnover } from '@gm/world';

/**
 * Event types every app world registers: the roster turnover's and the coach turnover's (E4, K7), and the
 * crisis engine's (L9.1, written by the career's locker room). A world
 * is created and unpacked with the same list (loop/transfer.ts), so every create and unpack site reads it.
 * Kept apart from binding.ts so the main-thread client can read it without the world content.
 */
export const WORLD_EVENT_TYPES = [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES, ...crisis.CRISIS_EVENT_TYPES];
