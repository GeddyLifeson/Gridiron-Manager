// Review screens of a career (career-wiring audit item 7): the glossary (N5.2) at the save's level and the decision
// log (N3.2, N3.3) over the career's stored game logs (systemState `career.decisionLog`, written after each seat
// game by the career year). The log is read from the world each time the screen draws, so a game played since the
// last visit shows without a reload. The truth view is never read here (N3.1.2): the read model shows the staff
// model's view only.
import { decisionLog, glossaryView, play } from '@gm/app-services';
import type { RouteSources } from '../../routes.ts';
import type { DecisionLogHost } from '../../screens/decision-log/index.ts';
import type { UiDecisionLog } from '../../screens/decision-log/view.ts';
import type { GlossaryHost } from '../../screens/glossary/index.ts';
import type { UiGlossary } from '../../screens/glossary/view.ts';
import type { SeatWorld } from '../port.ts';

export type ReviewSources = Pick<RouteSources, 'glossary' | 'decisionLog'>;

/** The glossary at the seat's level. Lessons ("Teach me this") open from the coaching school, which is not fed yet. */
export function glossaryHostFor(level: 'pro' | 'college'): GlossaryHost {
  return {
    level: () => level,
    glossary: (lv, filter, selectedId) => glossaryView.buildGlossary(lv, filter, selectedId) as unknown as UiGlossary,
  };
}

/** Every stored decision of the seat club, newest first; a log that fails its chain check is left out, not shown broken. */
export function decisionLogHostFor(seat: SeatWorld): DecisionLogHost {
  const views = () => play.decisionLogOf(seat.world).games.flatMap((g) => {
    try { return play.gameLogOf(seat.world, g.gameId)?.views() ?? []; } catch { return []; }
  });
  return {
    decisionLog: (filter) => decisionLog.buildDecisionLog(views(), seat.teamId, filter) as unknown as UiDecisionLog,
  };
}

export function reviewSources(seat: SeatWorld): ReviewSources {
  return { glossary: glossaryHostFor(seat.level), decisionLog: decisionLogHostFor(seat) };
}
