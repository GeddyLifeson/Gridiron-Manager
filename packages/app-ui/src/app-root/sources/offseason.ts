// The offseason window's team screens (audit item 7; C7 draft, C8 free agency, L5.2.1 power, OD-01..05). After
// the season point the world stands at week 0 with its moves step not yet run; until the user steps the week, the
// draft room takes his board and the free agency screen his signing list. The world's front office reads both
// for his club when the step runs. Each host is made only for a career year at a pro seat.
import { play } from '@gm/app-services';
import type { CircuitIntent, CircuitUi, DraftCircuitHost } from '../../screens/draft-circuit/index.ts';
import type { DraftIntent, DraftRoomHost, DraftRoomUi } from '../../screens/draft-room/index.ts';
import type { FaIntent, FreeAgencyHost, FreeAgencyUi, SigningIntent, SigningsUi } from '../../screens/free-agency/index.ts';
import type { SeatWorld } from '../port.ts';

function argsOf(seat: SeatWorld, year: play.CareerYear): play.SeatDraftArgs {
  return { world: year.world, binding: year.turnoverBinding, teamId: seat.teamId, userPersonId: seat.userPersonId, desk: year.offseason };
}

/** A list move: on at `at`, or off when `at` is null. */
function moveOn(desk: play.OffseasonDesk, which: play.OffseasonList, season: number, i: { personId: number; at: number | null }): void {
  if (i.at === null) desk.remove(which, season, i.personId);
  else desk.place(which, season, i.personId, i.at);
}

function liveArgsOf(seat: SeatWorld, year: play.CareerYear): play.SeatLiveArgs {
  return { ...argsOf(seat, year), contracts: year.contractsBinding };
}

interface Reply { readonly ok: boolean; readonly rule?: string; readonly message?: string; readonly fix?: string; readonly reply?: string; readonly reason?: string; readonly ask?: { apyCents: number; years: number; guaranteedYears: number } }

/** A refusal or an agent's answer in words, for the screen's reply line. */
function replyText(r: Reply): string | null {
  if (!r.ok) return `${r.message ?? ''} (${r.rule ?? ''}): ${r.fix ?? ''}`;
  if (r.reply === 'counter' && r.ask) return `His agent counters: ${r.ask.years} years at $${Math.round(r.ask.apyCents / 100).toLocaleString('en-US')} a year, ${r.ask.guaranteedYears} guaranteed.`;
  if (r.reply === 'agree') return 'Terms agreed.';
  if (r.reply === 'wait') return `His agent waits: ${r.reason ?? ''}.`;
  return null;
}

/**
 * The draft room in the window. Before the draft: the selection order, the user's picks and his board, which takes
 * list moves (OD-01), and a start button (LV-01: the draft starts once the league year has opened). Once started:
 * the live room, pick by pick, with the clock, offers and the user's picks or voice (C7.3.1, C7.2.3, M4.5.1).
 */
export function draftRoomHostFor(seat: SeatWorld, onChange?: () => void): DraftRoomHost | null {
  const year = seat.year;
  if (!year || seat.level !== 'pro') return null;
  let blocked: string | null = null;
  return {
    view: () => {
      if (!year.offseasonOpen) return null;
      const live = play.seatLiveDraftView(liveArgsOf(seat, year));
      if (live) return live as unknown as DraftRoomUi;
      const v = play.seatDraftRoomView(argsOf(seat, year));
      return v ? { ...(v as unknown as DraftRoomUi), myList: [...year.offseason.list('draft', year.world.date.seasonYear)], mayStart: true, startBlocked: blocked } : null;
    },
    dispatch: (i: DraftIntent) => {
      if (!year.offseasonOpen) return;
      if (i.kind === 'list') {
        // OD-01: before the draft only the board takes moves.
        if (play.seatLiveDraftView(liveArgsOf(seat, year))) return;
        moveOn(year.offseason, 'draft', year.world.date.seasonYear, i);
      } else {
        const r = play.seatLiveDraftAct(liveArgsOf(seat, year), i) as Reply;
        blocked = i.kind === 'start' && !r.ok ? r.message ?? null : null;
      }
      onChange?.();
    },
  };
}

/**
 * Free agency in the window: the market (tags, tenders, asks, offers and the window's stages, C8) at the pro level;
 * the plain signing list (OD-05) stays as the fallback when the market has no view.
 */
export function freeAgencyHostFor(seat: SeatWorld, onChange?: () => void): FreeAgencyHost | null {
  const year = seat.year;
  if (!year || seat.level !== 'pro') return null;
  let lastReply: string | null = null;
  return {
    view: () => {
      if (!year.offseasonOpen) return null;
      const v = play.seatMarketView(liveArgsOf(seat, year));
      return v ? { ...(v as unknown as FreeAgencyUi), mayAdvance: true, lastReply } : null;
    },
    dispatch: (i: FaIntent) => {
      // The call script (W-FA-1) has no agent model in the window yet; calls are not acts here.
      if (!year.offseasonOpen || i.kind === 'call') return;
      lastReply = replyText(play.seatMarketAct(liveArgsOf(seat, year), i) as Reply);
      onChange?.();
    },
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
