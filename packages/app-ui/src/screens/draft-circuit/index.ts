// @gm/app-ui, draft circuit screen (gap audit 2026-11-29 item 4, registry id team.draft_circuit). Until the
// integrator adds the route entry (`routes['team.draft_circuit'] = draftCircuitRoute(host)`), the career root
// shows it in the offseason window on Today.
import { createElement } from 'react';
import type { RouteEntry } from '../../shell/index.ts';
import { DraftCircuitScreen } from './DraftCircuitScreen.tsx';
import type { CircuitIntent, CircuitUi } from './view.ts';

export { DraftCircuitScreen, type DraftCircuitScreenProps } from './DraftCircuitScreen.tsx';
export * from './view.ts';

export const DRAFT_CIRCUIT_SCREEN_ID = 'team.draft_circuit';

/** What the host supplies: the user's circuit, and a sink for intents that answers with a result word. */
export interface DraftCircuitHost {
  view(): CircuitUi | null;
  dispatch(intent: CircuitIntent): string;
}

export function draftCircuitRoute(host: DraftCircuitHost): RouteEntry {
  return { render: () => createElement(DraftCircuitScreen, { host }) };
}
