// The production K5 adviser behind ManagerPort `advise` and `genericLine` (I5.1.2, K6.2.2; plans/head-coach-nuance.md
// item 1, handoff head-coach-nuance-game-wiring.md job A). It prices the last down of a series the way the analyst on
// the headset does: for go, field goal and punt, win probability is the sum over outcomes of probability times the
// win probability of the state it leads to (models `strength.chartCell` over the G-07 model, N2.4.1 rule 3 live cell).
//
// Three sets of chances go in, and the module never decides which is which by itself:
// - `truth(view)`: the chances the host holds as true for this game. They are never shown (I5.11.1); they feed the
//   decision record's truth view and centre the analyst's own read.
// - The analyst's estimates: the truth plus his error, one draw per estimate and decision, sized by his
//   `evaluation` (I5.1.2 "the true engine values plus error by analyst skill"). A perfect analyst reads the truth.
// - `book`: the generic decision-book chances with no opponent or matchup adjustment (I5.1.2 edge case: no analyst),
//   priced at the neutral chart state (N2.4.1 rule 1), not the live score and clock.
//
// Only the last down of a series is priced here today; the try, timeouts and challenges answer null and the staff
// layer shows no line for them.
import { strength, type wp as wpNs } from '@gm/models';
import type { Draws } from '../profile/index.ts';
import { param as mgmtParam } from '../management/params.ts';
import { chartRules } from '../management/state.ts';
import type { MgmtMath, RuleReader } from '../management/types.ts';
import type { DecisionView, FieldGeometry, GameSituation, Side } from './contract.ts';
import { yardsToGoal } from './instructions.ts';
import { P, byQuality, clamp } from './params.ts';
import type { AdvisorLine, ManagerPort } from './ports.ts';
import type { StaffMember } from './types.ts';

type Chances = strength.ChartEstimates;

export interface AdviserConfig {
  /** The side the adviser works for. */
  readonly side: Side;
  readonly model: wpNs.WpModel;
  readonly math: MgmtMath;
  readonly rules: RuleReader;
  readonly geometry: FieldGeometry;
  /** The adviser's team is the home team (WP model input). */
  readonly home: boolean;
  /** Strength gap in points the staff carries into the game, positive when his team is stronger (N2.6.1). Default 0. */
  readonly pregameGap?: number;
  /** The chances the host holds as true for this game (truth data, never shown). */
  truth(view: DecisionView): Chances;
  /** The decision book's generic chances: no opponent or matchup adjustment. */
  readonly book: Chances;
}

/** One option priced: win probability and its standard error. */
export interface PricedOption {
  readonly optionId: 'go' | 'field_goal' | 'punt';
  readonly wp: number;
  readonly se: number;
}

/** A last down priced with one set of chances. */
export interface FourthDownPrice {
  readonly options: readonly PricedOption[];
  /** Best option by these chances. */
  readonly best: PricedOption['optionId'];
  /** K5.2.1 rule 2: the field goal in range, else the punt, else going for it. */
  readonly habit: PricedOption['optionId'];
  /** Best minus habit, in win probability. */
  readonly margin: number;
  /** Margin inside the model's range: "coach's call" (N2.4.1 rule 2, N2.7.2). */
  readonly close: boolean;
}

/** The last down of a series for the side with the ball (J11.6.1). */
export function isLastDownFor(view: DecisionView, side: Side, downs: number): boolean {
  const s = view.situation;
  return view.request.type === 'snapping_call' && s.offense === side && s.playKind === 'scrimmage' && s.down !== null && s.down >= downs;
}

/** The scoreboard as the WP model reads it, from the side with the ball (models `strength.ChartBase`). */
export function liveBase(cfg: AdviserConfig, s: GameSituation): strength.ChartBase {
  const periods = cfg.rules.num('clock.periods');
  const len = cfg.rules.num('clock.period_length_s');
  const clockS = s.clockTenths / 10;
  const half = periods / 2;
  const firstHalf = !s.overtime && s.period <= half;
  const gameSecondsLeft = s.overtime ? clockS : (periods - s.period) * len + clockS;
  const halfSecondsLeft = s.overtime ? clockS : ((firstHalf ? half : periods) - s.period) * len + clockS;
  const me = s.offense, them = me === 0 ? 1 : 0;
  return {
    scoreDiff: s.score[me] - s.score[them], gameSecondsLeft, halfSecondsLeft, firstHalf,
    // Not on the scoreboard situation: who received the opening kickoff. Assumption: false (the chart's neutral value).
    receivesSecondHalfKickoff: false,
    timeoutsOffense: s.timeoutsLeft[me], timeoutsDefense: s.timeoutsLeft[them], home: cfg.home, pregameGap: cfg.pregameGap ?? 0,
  };
}

/** Whole yards for the chart: at least 1 to go, never more than the yards to the goal line. */
function spot(cfg: AdviserConfig, s: GameSituation): { ytg: number; dist: number } {
  const ytg = Math.max(1, Math.round(yardsToGoal(cfg.geometry, s)));
  const dist = Math.min(ytg, Math.max(1, Math.round(s.distanceYd ?? 1)));
  return { ytg, dist };
}

/** Prices the three units at a base state with one set of chances. */
export function priceLastDown(cfg: AdviserConfig, base: strength.ChartBase, ytg: number, dist: number, c: Chances): FourthDownPrice {
  const cell = strength.chartCell(cfg.model, base, chartRules(cfg.rules), c, ytg, dist, [], cfg.math);
  const options: PricedOption[] = cell.options.map((o) => ({ optionId: o.option, wp: o.wp, se: o.se }));
  const has = (id: PricedOption['optionId']) => options.some((o) => o.optionId === id);
  const inRange = has('field_goal') && c.fieldGoal(ytg) >= mgmtParam('fourth.fgRangeMin');
  const habit = inRange ? 'field_goal' : has('punt') ? 'punt' : 'go';
  const habitWp = options.find((o) => o.optionId === habit)?.wp ?? 0;
  const top = options.find((o) => o.optionId === cell.model)!;
  return { options, best: cell.model, habit, margin: top.wp - habitWp, close: cell.coachsCall };
}

/** The live last down priced with the given chances, or null when the view is not a last down of `cfg.side`. */
export function priceView(cfg: AdviserConfig, view: DecisionView, c: Chances): FourthDownPrice | null {
  if (!isLastDownFor(view, cfg.side, cfg.rules.num('series.downs'))) return null;
  const { ytg, dist } = spot(cfg, view.situation);
  return priceLastDown(cfg, liveBase(cfg, view.situation), ytg, dist, c);
}

/** Error sizes of an analyst's reads by his evaluation (I5.1.2): the worst analyst at max, the best at min. */
export function analystErrorSd(m: StaffMember): { convert: number; fieldGoal: number; puntYd: number } {
  const z = m.profile.behavior.evaluation;
  return {
    convert: byQuality(z, P('advisor_convert_sd_max'), P('advisor_convert_sd_min')),
    fieldGoal: byQuality(z, P('advisor_fg_sd_max'), P('advisor_fg_sd_min')),
    puntYd: byQuality(z, P('advisor_punt_sd_yd_max'), P('advisor_punt_sd_yd_min')),
  };
}

/**
 * His read of the chances: the truth with one error per kind of estimate (his read of his own short yardage, his
 * kicker, his punter), the same shift at every distance. Three normals, always drawn, in this order.
 */
export function analystChances(truth: Chances, m: StaffMember, d: Draws): Chances {
  const sd = analystErrorSd(m);
  const eC = d.normal() * sd.convert, eF = d.normal() * sd.fieldGoal, eP = d.normal() * sd.puntYd;
  const lo = P('advisor_chance_floor'), hi = 1 - lo;
  return {
    convert: (dist, ytg) => clamp(truth.convert(dist, ytg) + eC, lo, hi),
    fieldGoal: (ytg) => { const f = truth.fieldGoal(ytg); return f > 0 ? clamp(f + eF, lo, hi) : 0; },
    missedFieldGoalSpot: (ytg) => truth.missedFieldGoalSpot(ytg),
    punt: (ytg) => { const p = truth.punt(ytg); return p === null ? null : clamp(p + eP, 1, 99); },
    kickTry: clamp(truth.kickTry + eF, lo, hi),
    twoPoint: clamp(truth.twoPoint + eC, lo, hi),
  };
}

function line(p: FourthDownPrice): AdvisorLine {
  return { optionId: p.best, margin: p.margin, close: p.close, estimates: p.options.map((o) => ({ optionId: o.optionId, wp: o.wp })) };
}

/** ManagerPort `advise` and `genericLine` from the chart. The staff layer leans the line (advice.ts). */
export function chartAdviser(cfg: AdviserConfig): Pick<ManagerPort, 'advise' | 'genericLine'> {
  return {
    advise(view, analyst, draws) {
      if (!isLastDownFor(view, cfg.side, cfg.rules.num('series.downs'))) return null;
      const p = priceView(cfg, view, analystChances(cfg.truth(view), analyst, draws));
      return p === null ? null : line(p);
    },
    genericLine(view) {
      if (!isLastDownFor(view, cfg.side, cfg.rules.num('series.downs'))) return null;
      const { ytg, dist } = spot(cfg, view.situation);
      const s = view.situation;
      const base = strength.neutralBase(s.timeoutsLeft[s.offense], cfg.pregameGap ?? 0, cfg.home);
      return line(priceLastDown(cfg, base, ytg, dist, cfg.book));
    },
  };
}
