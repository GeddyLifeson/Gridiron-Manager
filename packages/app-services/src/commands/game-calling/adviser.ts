// The seat staff's adviser for a game (I5.1.2, K6.2.2; head-coach-nuance game wiring job A): coach-ai's chart adviser
// over the G-07 win probability model, with the league chances as this game's truth and as the decision book.
import { staff } from '@gm/coach-ai';
import { ep, wp } from '@gm/models';
import type { GameDeps, Side } from '@gm/schema';
import { leagueChances } from './chances.ts';

let model: wp.WpModel | null = null;

/**
 * The baseline win probability model (nflverse fit, models wp). Loaded once. College games use it too (Assumption:
 * no college fit yet; the WP model reads the rule set's clock only through the state).
 */
export function baselineWpModel(): wp.WpModel {
  model ??= wp.loadWpModel(wp.BASELINE_WP_MODEL, ep.loadEpModel(ep.BASELINE_EP_MODEL));
  return model;
}

export interface SeatAdviserOptions {
  readonly side: Side;
  readonly deps: Pick<GameDeps, 'rules' | 'geometry' | 'math'>;
  readonly home: boolean;
}

/** The adviser config for the seat's side of one game. */
export function seatAdviserConfig(o: SeatAdviserOptions): staff.AdviserConfig {
  const chances = leagueChances(o.deps.rules);
  return {
    side: o.side, model: baselineWpModel(), math: o.deps.math, rules: o.deps.rules, geometry: o.deps.geometry, home: o.home,
    truth: () => chances, book: chances,
  };
}
