// Team screens that read and command the career year's desks (career-wiring audit item 7): roster moves (the
// roster engine state of the seat's competition, G-15/G-70), the practice planner (the week's practice desk, G-65)
// and the recruiting board (the user's recruiting desk over the world's recruiting state, T4). Each host is made
// only when the career has a year running (not on a quick start) and the screen applies at the seat's level.
import { play } from '@gm/app-services';
import type { PracticePlannerView } from '../../screens/practice/index.ts';
import type { RecruitingHost, RecruitingIntent, RecruitingUi } from '../../screens/recruiting/index.ts';
import type { RosterMovesHost, RosterMovesUi } from '../../screens/roster-moves/index.ts';
import type { SeatWorld } from '../port.ts';

/** Roster moves over the career year's league rosters; moves the user does not hold go as requests (play team-roster-moves). */
export function rosterMovesHostFor(seat: SeatWorld, onChange?: () => void): RosterMovesHost | null {
  const year = seat.year, ruleSetId = seat.ruleSetId;
  if (!year || !ruleSetId) return null;
  const args: play.SeatRosterArgs = { year, teamId: seat.teamId, level: seat.level, userPersonId: seat.userPersonId, ruleSetId };
  return {
    view: () => play.seatRosterMovesView(args) as unknown as RosterMovesUi,
    dispatch: (i) => {
      const r = play.seatRosterIntent(args, i);
      // A submitted list goes to the season session with the depth chart: the seat dresses the coach's actives.
      if (r.ok && i.kind === 'submit_list') {
        const list = play.submittedList(year, seat.teamId);
        seat.setDepthChart?.({ ...play.seatDepthOf(year.world, seat.teamId), actives: list ? [...list.actives] : null });
      }
      onChange?.();
    },
  };
}

/** The practice planner shows the week's first planned practice, or the staff's week when the user planned none. */
export function practiceSourceFor(seat: SeatWorld): { getModel: () => PracticePlannerView | null } | null {
  const year = seat.year;
  if (!year) return null;
  return {
    getModel: () => {
      const desk = year.practice;
      const plan = desk.planned[0] ?? desk.staffPlan(year.world.date.dayIndex, year.world.date.seasonYear, year.world.week);
      return desk.view(plan) as PracticePlannerView;
    },
  };
}

/** The recruiting board (college careers): acts queue on the desk for the next recruiting day; the Area tab reads and moves the staff's areas (RB-04). */
export function recruitingHostFor(seat: SeatWorld, onChange?: () => void): RecruitingHost | null {
  const year = seat.year;
  if (!year || seat.level !== 'college') return null;
  const args: play.SeatRecruitingArgs = { year, teamId: seat.teamId, userPersonId: seat.userPersonId };
  let filter: play.BoardFilter = {};
  return {
    view: (list) => {
      const board = play.seatRecruitingView(args, list, filter);
      return board ? ({ ...board, areas: play.seatRecruitingAreasView(args) } as unknown as RecruitingUi) : null;
    },
    dispatch: (i: RecruitingIntent) => {
      if (i.kind === 'filter') filter = { position: i.position, region: i.region, source: i.source };
      else if (i.kind === 'assign_area') play.seatAssignArea(args, i.toStaffId, i.pieces);
      else if (i.kind === 'act' || i.kind === 'film' || i.kind === 'offer' || i.kind === 'grade') play.seatRecruitingIntent(args, i);
      else return;
      onChange?.();
    },
  };
}
