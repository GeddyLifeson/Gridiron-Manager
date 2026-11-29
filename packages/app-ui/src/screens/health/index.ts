// Health and availability screen package entry (H5; screens.json `team.health`). The integrator adds
// `healthRoute(host)` to the route table under SCREEN_ID.
import { createElement } from 'react';
import type { RouteEntry } from '../../shell/index.ts';
import { HealthScreen } from './HealthScreen.tsx';
import type { HealthUiIntent, UiHealth } from './view.ts';

export { HealthScreen, type HealthScreenProps } from './HealthScreen.tsx';
export * from './view.ts';

export const SCREEN_ID = 'team.health';

/** What the host supplies: the report, a sink for intents, and the last refusal (null when the last intent was done). */
export interface HealthHost {
  view(): UiHealth | null;
  dispatch(intent: HealthUiIntent): void;
  lastRefusal(): string | null;
}

export function healthRoute(host: HealthHost): RouteEntry {
  return {
    render: (p) => createElement(HealthScreen, {
      view: host.view(),
      readOnly: p.readOnly,
      refusal: host.lastRefusal(),
      onIntent: (i) => {
        if (i.kind === 'open_player') { p.navigate(`/team/player/${i.personId}`); return; }
        host.dispatch(i);
      },
    }),
  };
}
