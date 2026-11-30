// @gm/app-ui, cutdown screen (registry id team.cutdown; M6.4, L5.2.1). Route entry: `cutdownRoute(host)`.
import { createElement } from 'react';
import type { RouteEntry } from '../../shell/index.ts';
import { CutdownScreen } from './CutdownScreen.tsx';
import type { CutdownIntent, CutdownUi, UiStrength } from './view.ts';

export { CutdownScreen, type CutdownScreenProps } from './CutdownScreen.tsx';
export * from './view.ts';

export const CUTDOWN_SCREEN_ID = 'team.cutdown';

/** What the host supplies: the current read model for the user's club, and a sink for intents. */
export interface CutdownHost {
  view(): CutdownUi | null;
  dispatch(intent: CutdownIntent): void;
}

const STRENGTH_OPTS: readonly string[] = ['mention', 'recommend', 'insist'];
const isStrength = (s: string | undefined): s is UiStrength => !!s && STRENGTH_OPTS.includes(s);

/** The route entry. The chosen push strength is a view option of the address (O1.1.3). */
export function cutdownRoute(host: CutdownHost): RouteEntry {
  return {
    render: (p) => createElement(CutdownScreen, {
      view: host.view(),
      strength: isStrength(p.location.view.strength) ? p.location.view.strength : 'recommend',
      readOnly: p.readOnly,
      onStrength: (strength) => p.setView({ ...p.location.view, strength }),
      onIntent: (i) => host.dispatch(i),
    }),
  };
}
