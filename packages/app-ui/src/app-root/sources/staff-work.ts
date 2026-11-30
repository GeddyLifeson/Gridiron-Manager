// Staff work week source (S3.1.1, O7.3.1): the user's task list, the film desk forms and hand-ins, read from the
// career's staff work desk through app-services' public entry. A hand-in that lands asks the root to draw again;
// a refused one keeps the view. `context` is the career year's `staffWorkContext` (read on every call, so the
// screen follows the week as the career advances).
import { play } from '@gm/app-services';
import type { StaffFormScreenView, StaffWorkScreenCommand, StaffWorkScreenView, StaffHandInResult } from '../../screens/staff-work/index.ts';

export interface StaffWorkSource {
  readonly getModel: () => StaffWorkScreenView | null;
  readonly form: (dutyId: string) => StaffFormScreenView | null;
  readonly onCommand: (c: StaffWorkScreenCommand) => StaffHandInResult;
}

export function staffWorkSource(context: () => play.StaffWeekContext, redraw?: () => void): StaffWorkSource {
  return {
    getModel: () => play.staffWorkView(context()),
    form: (dutyId) => play.staffFormView(context(), dutyId),
    onCommand: (c) => {
      const r = play.staffWorkCommand(context(), c);
      if (r === 'ok') redraw?.();
      return r;
    },
  };
}
