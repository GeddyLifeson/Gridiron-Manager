// Health, player designer and coaching school in a career (full app test 2026-11-29: these screens showed "not built
// yet" because no career source fed them). Each host reads and writes the seat's world through app-services, so a
// button press changes the world (and the save, which carries the world's system state):
// - team.health: the trainer's report for the user's rung; pressing a case writes the pressed case back (D11.3.3).
// - people.player_designer: the designer over the seat world; a running career shows it closed by D13.1.1.
// - school.lessons / school.drills: the curriculum map; opening a lesson records it and the terms it shows, then
//   opens the glossary on the lesson's first term. The kneel-down card (N5.3.3) is graded against the exact answer
//   from the save's rule set and recorded in the school store. The call-speed drill (N5.3.1) calls from the football
//   desk's offense sheet (`seat.callSheet`); its reps are graded and recorded there too.
import { play } from '@gm/app-services';
import type { RouteSources } from '../../routes.ts';
import type { HealthHost, UiHealth } from '../../screens/health/index.ts';
import type { PlayerDesignerHost, PlayerDesignerUi } from '../../screens/player-designer/index.ts';
import type { SchoolData } from '../../screens/school/index.ts';
import type { SeatWorld } from '../port.ts';

export type PeopleToolSources = Pick<RouteSources, 'health' | 'playerDesigner' | 'school'>;

export function healthHostFor(seat: SeatWorld, onChange?: () => void): HealthHost {
  let refusal: string | null = null;
  return {
    view: () => play.seatHealthView(seat.world, seat.teamId, seat.userPersonId) as unknown as UiHealth,
    lastRefusal: () => refusal,
    dispatch: (i) => {
      if (i.kind === 'press') refusal = play.pressSeatCase(seat.world, seat.teamId, seat.userPersonId, i.caseId, i.pressure);
      else if (i.kind === 'surgery') refusal = play.decideSeatSurgery(seat.world, seat.teamId, seat.userPersonId, i.caseId, i.ask, seat.year?.schedule);
      else return;
      onChange?.();
    },
  };
}

export function playerDesignerHostFor(seat: SeatWorld, onChange?: () => void): PlayerDesignerHost {
  const host = play.seatDesignerHost(seat.world, seat.userPersonId);
  // Opened on first draw, so building the career's sources reads nothing from the world.
  return {
    view: () => { if (host.view() === null) host.open(); return host.view() as unknown as PlayerDesignerUi | null; },
    dispatch: (i) => { host.dispatch(i as never); onChange?.(); },
  };
}

export function schoolSourceFor(seat: SeatWorld, onChange?: () => void): NonNullable<RouteSources['school']> {
  // The kneel drill needs the save's rule set; a seat without one shows the records only.
  const kneelRules = () => (seat.ruleSetId ? play.seatTeachingRules(seat.ruleSetId) : null);
  return {
    load: () => {
      const data = play.seatSchoolView(seat.world, seat.userPersonId ?? 0, seat.level) as unknown as SchoolData;
      const rules = kneelRules();
      if (!rules) return data;
      const last = play.schoolStoreOf(seat.world).lastClock ?? null;
      const call = seat.ruleSetId ? { card: play.seatCallCard(seat.world, seat.ruleSetId, rules, seat.callSheet?.() ?? null), last: play.callStoreOf(seat.world).last } : undefined;
      return { ...data, kneel: { card: play.seatKneelProblem(seat.world, seat.level, rules), last }, ...(call ? { call } : {}) } as unknown as SchoolData;
    },
    answerKneel: (_p, a) => {
      const rules = kneelRules();
      if (!rules) return;
      play.answerSeatKneel(seat.world, seat.level, rules, a);
      onChange?.();
    },
    answerCall: (_p, a) => {
      const rules = kneelRules();
      if (!rules || !seat.ruleSetId) return;
      play.answerSeatCall(seat.world, seat.ruleSetId, rules, seat.callSheet?.() ?? null, a);
      onChange?.();
    },
    openLesson: (p, lessonId) => {
      const r = play.openSeatLesson(seat.world, lessonId);
      onChange?.();
      if (r?.firstTerm) p.navigate(`/school/glossary?term=${encodeURIComponent(r.firstTerm)}`);
    },
  };
}

export function peopleToolSources(seat: SeatWorld, onChange?: () => void): PeopleToolSources {
  return { health: healthHostFor(seat, onChange), playerDesigner: playerDesignerHostFor(seat, onChange), school: schoolSourceFor(seat, onChange) };
}
