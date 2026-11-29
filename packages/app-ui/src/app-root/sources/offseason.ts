// The offseason window's team screens (audit item 7; C7 draft, C8 free agency, L5.2.1 power, OD-01..05). After
// the season point the world stands at week 0 with its moves step not yet run; until the user steps the week, the
// draft room takes his board and the free agency screen his signing list. The world's front office reads both
// for his club when the step runs. Each host is made only for a career year at a pro seat.
import { play } from '@gm/app-services';
import type { CircuitIntent, CircuitUi, DraftCircuitHost } from '../../screens/draft-circuit/index.ts';
import type { DraftIntent, DraftRoomHost, DraftRoomUi } from '../../screens/draft-room/index.ts';
import type { FreeAgencyHost, SigningIntent, SigningsUi } from '../../screens/free-agency/index.ts';
import type { SeatWorld } from '../port.ts';

function argsOf(seat: SeatWorld, year: play.CareerYear): play.SeatDraftArgs {
  return { world: year.world, binding: year.turnoverBinding, teamId: seat.teamId, userPersonId: seat.userPersonId, desk: year.offseason };
}

/** A list move: on at `at`, or off when `at` is null. */
function moveOn(desk: play.OffseasonDesk, which: play.OffseasonList, season: number, i: { personId: number; at: number | null }): void {
  if (i.at === null) desk.remove(which, season, i.personId);
  else desk.place(which, season, i.personId, i.at);
}

/** The draft room before the draft: the selection order, the user's picks and his board (the staff's order after it). */
export function draftRoomHostFor(seat: SeatWorld, onChange?: () => void): DraftRoomHost | null {
  const year = seat.year;
  if (!year || seat.level !== 'pro') return null;
  return {
    view: () => {
      if (!year.offseasonOpen) return null;
      const v = play.seatDraftRoomView(argsOf(seat, year));
      return v ? { ...(v as unknown as DraftRoomUi), myList: [...year.offseason.list('draft', year.world.date.seasonYear)] } : null;
    },
    dispatch: (i: DraftIntent) => {
      // OD-01: before the draft only the board takes moves; the picks are made by the world's moves step.
      if (i.kind !== 'list' || !year.offseasonOpen) return;
      moveOn(year.offseason, 'draft', year.world.date.seasonYear, i);
      onChange?.();
    },
  };
}

/** Free agency in the window: the signing list over the free agents the coming moves pass offers (OD-05). */
export function freeAgencyHostFor(seat: SeatWorld, onChange?: () => void): FreeAgencyHost | null {
  const year = seat.year;
  if (!year || seat.level !== 'pro') return null;
  return {
    view: () => null,
    dispatch: () => undefined,
    signings: () => (year.offseasonOpen ? (play.seatSigningsView(argsOf(seat, year)) as unknown as SigningsUi | null) : null),
    dispatchSigning: (i: SigningIntent) => {
      if (!year.offseasonOpen) return;
      moveOn(year.offseason, 'signings', year.world.date.seasonYear, i);
      onChange?.();
    },
  };
}

/**
 * The draft circuit in the window (gap audit item 4): the user's pro days, workouts, visits with interviews, and
 * grades (app-services play/draft-circuit). Null away from a pro seat; the view is null once the window closes.
 */
export function draftCircuitHostFor(seat: SeatWorld, onChange?: () => void): DraftCircuitHost | null {
  const year = seat.year;
  if (!year || seat.level !== 'pro') return null;
  return {
    view: () => (year.offseasonOpen ? (play.circuitScreenView(year.circuitContext()) as unknown as CircuitUi | null) : null),
    dispatch: (i: CircuitIntent) => {
      if (!year.offseasonOpen) return 'no_circuit';
      const ctx = year.circuitContext();
      const r = i.kind === 'pro_day' ? play.attendProDay(ctx, i.proDayId)
        : i.kind === 'workout' ? play.privateWorkout(ctx, i.personId, i.daysOut)
          : i.kind === 'visit' ? play.facilityVisit(ctx, i.personId, i.daysOut, i.lines)
            : play.handInGrade(ctx, i.personId, i.value);
      onChange?.();
      return r;
    },
  };
}
