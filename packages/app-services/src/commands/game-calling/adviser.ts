// The seat staff's adviser for a game (I5.1.2, K6.2.2; head-coach-nuance game wiring job A): coach-ai's chart adviser
// over the G-07 win probability model. The truth of this game is the engine's own chances for the seat's side
// (engine-chances.ts: this game's kicker, weather and moment for field goals, the measured engine table for the rest);
// the league chances are the decision book.
import { staff } from '@gm/coach-ai';
import { ep, wp } from '@gm/models';
import type { GameDeps, GameInput, Side } from '@gm/schema';
import { leagueChances } from './chances.ts';
import { engineChances, type EngineResolver } from './engine-chances.ts';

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
  readonly deps: Pick<GameDeps, 'rules' | 'params' | 'geometry' | 'math'> & { readonly resolver: Pick<GameDeps['resolver'], 'id'> };
  readonly home: boolean;
  /** The game: the side's kick unit and the weather (truth data, for the truth view only). */
  readonly input: Pick<GameInput, 'teams' | 'environment'>;
}

/** The adviser config for the seat's side of one game. */
export function seatAdviserConfig(o: SeatAdviserOptions): staff.AdviserConfig {
  const book = leagueChances(o.deps.rules);
  const resolver: EngineResolver = o.deps.resolver.id === 'reference' ? 'reference' : 'tick';
  const engine = { input: o.input, side: o.side, rules: o.deps.rules, params: o.deps.params, geometry: o.deps.geometry, resolver, book };
  return {
    side: o.side, model: baselineWpModel(), math: o.deps.math, rules: o.deps.rules, geometry: o.deps.geometry, home: o.home,
    truth: (view) => engineChances(engine, view.situation), book,
  };
}
