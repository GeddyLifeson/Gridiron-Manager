// The engine's own last-down chances for one game (I5.1.2 "the true engine values"; thread "Use engine odds for
// fourth-down advice"). The adviser's truth view: what the engine that plays this game will actually do, so the
// decision record grades a call against the odds the outcome was drawn from. The league table (chances.ts) stays
// the decision book, since a book has no matchup in it.
//
// - Field goals and kicked tries, tick engine: the engine's own make model computed with no draw
//   (`ball.estimateMakeChance`, J9.4.2 item 6) from this game's TRUE kicker, holder and snapper grades, the game's
//   weather and the pressure of the moment. That is the expression the live kick is drawn from, so it is exact
//   except for blocks, which the tick engine does not build yet (kick-op.ts header).
// - Field goals, reference resolver: the reference resolver does not read the kicker; the measured table.
// - Conversion by yards to go, punts and two-point tries: the measured engine table (engine-chances-table.ts),
//   by level and resolver. No matchup yet: the engine's response to the offense's short-yardage strength and to the
//   punter has not been measured, so the truth is the engine's league average for those (owed, see the PR).
import { ball, contest } from '@gm/engine-core';
import { environment } from '@gm/engine-game';
import type { strength } from '@gm/models';
import type { FieldGeometry, GameInput, GameSituation, ParamTable, RuleSet, Side } from '@gm/schema';
import { ENGINE_CHANCES, type EngineChanceTable } from './engine-chances-table.ts';

export type EngineResolver = 'tick' | 'reference';

/** Kick unit slot order (world season KICK_ROLES): snapper first, holder and kicker last. */
const KICK_SLOT = { snapper: 0, holder: 9, kicker: 10 } as const;
/** Hold depth behind the line, yards (starter content field goal unit: holder at -7, J9.4.1). */
const HOLD_DEPTH_YD = 7;
/** Below this many snaps a band of the fourth-down table falls back to the same band on third downs. */
const MIN_BAND_SNAPS = 100;
/** Not considered: a punt that nets under this (same rule as the book, chances.ts; Assumption). */
const PUNT_MIN_NET_YD = 15;

const bandIndex = (bands: readonly (number | null)[], v: number): number => {
  const i = bands.findIndex((u) => u === null || v <= u);
  return i < 0 ? bands.length - 1 : i;
};

export function tableFor(rules: RuleSet, resolver: EngineResolver): EngineChanceTable {
  const level = rules.level === 'college' ? 'college' : 'pro';
  const t = ENGINE_CHANCES[`${level}:${resolver}`];
  if (!t) throw new Error(`engine chances: no measured table for ${level}:${resolver}`);
  return t;
}

/** Engine conversion share at a distance: the fourth-down band, or the third-down band when that is thin. */
export function engineConvert(t: EngineChanceTable, distanceYd: number): number {
  const i = bandIndex(t.toGoBands, Math.max(1, Math.ceil(distanceYd - 1e-9)));
  const [share, n] = t.fourth[i]!;
  return n >= MIN_BAND_SNAPS ? share : t.third[i]![0];
}

/** Where a punt from `ytg` leaves the receiving team (yards from its own goal): band centres, linear between. */
export function enginePuntEnd(t: EngineChanceTable, ytg: number): number {
  const centres = t.puntBands.map((u, i) => (u === null ? (t.puntBands[i - 1]! + 1 + 5) : u - 4.5));
  const ends = t.puntEnd.map(([m]) => m);
  if (ytg <= centres[0]!) return ends[0]!;
  for (let i = 1; i < centres.length; i++) {
    if (ytg <= centres[i]!) return ends[i - 1]! + ((ends[i]! - ends[i - 1]!) * (ytg - centres[i - 1]!)) / (centres[i]! - centres[i - 1]!);
  }
  return ends[ends.length - 1]!;
}

export interface PlaceKickContext {
  readonly input: Pick<GameInput, 'teams' | 'environment'>;
  readonly side: Side;
  readonly rules: RuleSet;
  readonly params: ParamTable;
  readonly geometry: FieldGeometry;
}

type KickKindKey = 'field_goal' | 'try_kick';

/** The unit's player in a slot: the kind's own unit (`kick:<kind>`, seat-depth.ts), else the plain kick unit. */
function zOf(team: GameInput['teams'][number], kind: KickKindKey, slot: number, attr: string): number {
  const id = (team.depth[`kick:${kind}`] ?? team.depth['kick'])?.[slot];
  const p = id === undefined ? undefined : team.players.find((x) => x.playerId === id);
  return contest.issToZ(p?.attributes[attr] ?? 50);
}

/**
 * Tick engine make chance of a place kick snapped `ytg` yards from the goal, for the side's kick unit in this game,
 * in the situation `s` (weather, hash and the pressure of the moment). Crowd noise in the pressure term: the game's
 * base noise (Assumption: the decision view carries no live crowd level).
 */
export function placeKickChance(c: PlaceKickContext, s: GameSituation, ytg: number, kind: KickKindKey = 'field_goal'): number {
  const team = c.input.teams[c.side];
  const dir = s.attackDir;
  const goalX = dir === 1 ? c.geometry.goalLineEastX : c.geometry.goalLineWestX;
  const holdX = goalX - dir * (ytg + HOLD_DEPTH_YD);
  const pressure = environment.pressureOfMoment({ period: s.period, clockTenths: s.clockTenths, down: null, goalToGo: false, score: s.score }, c.input.environment.noiseBase, c.rules, c.params);
  const p = ball.ballParams(c.params);
  return ball.estimateMakeChance({
    geometry: c.geometry, environment: c.input.environment, holdX, holdY: s.ballY, attackDir: dir,
    zLeg: zOf(team, kind, KICK_SLOT.kicker, 'leg_strength_place_kick'), zAccuracy: zOf(team, kind, KICK_SLOT.kicker, 'accuracy_place_kick'),
    zComposure: zOf(team, kind, KICK_SLOT.kicker, 'composure'), pressure,
  }, { zSnap: zOf(team, kind, KICK_SLOT.snapper, 'long_snap'), zHold: zOf(team, kind, KICK_SLOT.holder, 'holding'), hurried: false }, p);
}

/**
 * Table make share of a field goal snapped `ytg` from the goal. The last kick band has no upper bound, so past the
 * book's range (chances.ts FG_MAX_KICK_YD, where the book's chance is 0) no kick is tried: without this a 90-yard
 * kick would carry the long band's share.
 */
function tableFieldGoal(t: EngineChanceTable, book: strength.ChartEstimates, ytg: number): number {
  return book.fieldGoal(ytg) > 0 ? t.fieldGoal[bandIndex(t.kickBands, ytg + 17)]![0] : 0;
}

export interface EngineChanceOptions extends PlaceKickContext {
  readonly resolver: EngineResolver;
  /** The league chances (the book), for the miss spot rule. */
  readonly book: strength.ChartEstimates;
}

/** The engine's chances for the side at one decision (situation `s`). */
export function engineChances(o: EngineChanceOptions, s: GameSituation): strength.ChartEstimates {
  const t = tableFor(o.rules, o.resolver);
  const field = o.rules.num('field.goal_to_goal_yd');
  const tick = o.resolver === 'tick';
  const kickTryYtg = o.rules.num('try.kick_snap_yardline');
  return {
    convert: (d) => engineConvert(t, d),
    fieldGoal: (ytg) => (tick ? placeKickChance(o, s, ytg) : tableFieldGoal(t, o.book, ytg)),
    missedFieldGoalSpot: o.book.missedFieldGoalSpot,
    punt: (ytg) => {
      const end = enginePuntEnd(t, ytg);
      return ytg - end < PUNT_MIN_NET_YD ? null : field - end;
    },
    kickTry: tick ? placeKickChance(o, s, kickTryYtg, 'try_kick') : t.kickTry[0],
    twoPoint: t.twoPoint[0],
  };
}

/**
 * The engine's chances with no game in hand (an interview board, a lesson): the measured table for every unit,
 * field goals included, so the kicker is the engine's league-average kicker at the default grade (table header).
 */
export function tableChances(rules: RuleSet, resolver: EngineResolver, book: strength.ChartEstimates): strength.ChartEstimates {
  const t = tableFor(rules, resolver);
  const field = rules.num('field.goal_to_goal_yd');
  return {
    convert: (d) => engineConvert(t, d),
    fieldGoal: (ytg) => tableFieldGoal(t, book, ytg),
    missedFieldGoalSpot: book.missedFieldGoalSpot,
    punt: (ytg) => {
      const end = enginePuntEnd(t, ytg);
      return ytg - end < PUNT_MIN_NET_YD ? null : field - end;
    },
    kickTry: t.kickTry[0],
    twoPoint: t.twoPoint[0],
  };
}
