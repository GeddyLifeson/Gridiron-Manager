// The engine's own last-down chances for one game (I5.1.2 "the true engine values"; thread "Use engine odds for
// fourth-down advice"). The adviser's truth view: what the engine that plays this game will actually do, so the
// decision record grades a call against the odds the outcome was drawn from. The league table (chances.ts) stays
// the decision book, since a book has no matchup in it.
//
// - Field goals and kicked tries, tick engine: the engine's own make model computed with no draw
//   (`ball.estimateMakeChance`, J9.4.2 item 6) from this game's TRUE kicker, holder and snapper grades, the game's
//   weather and the pressure of the moment. That is the expression the live kick is drawn from; the engine's measured
//   block share at the kick's distance (ENGINE_KICK_BLOCKS) is taken off it, since a blocked kick is never made.
// - Field goals, reference resolver: the reference resolver does not read the kicker; the measured table.
// - Conversion by yards to go, punts and two-point tries: the measured engine table (engine-chances-table.ts),
//   by level and resolver, moved by this game's matchup (thread "Add matchup effects to conversions and punts"):
//   conversion and two-point tries by the gap between the side's offense unit and the opponent's defense unit, on the
//   logit scale; the punt end by the side's punter against the table's roster level, in yards. The slopes are the
//   engine's own measured response (ENGINE_MATCHUP), so the truth stays what the engine will draw from.
import { ball, contest } from '@gm/engine-core';
import { environment } from '@gm/engine-game';
import type { strength } from '@gm/models';
import { generator } from '@gm/people';
import type { FieldGeometry, GameInput, GameSituation, ParamTable, RuleSet, Side, SimTeam } from '@gm/schema';
import { ENGINE_CHANCES, ENGINE_KICK_BLOCKS, ENGINE_MATCHUP, type EngineChanceTable, type EngineKickBlocks, type EngineMatchupSlopes } from './engine-chances-table.ts';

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

/** Profile position of each engine slot (content port order, seat-depth.ts SLOTS): its primary grades are the job's. */
const OFFENSE_SLOT_PROFILE = ['OT', 'IOL', 'IOL', 'IOL', 'OT', 'QB', 'RB', 'WR', 'WR', 'TE', 'WR'] as const;
const DEFENSE_SLOT_PROFILE = ['EDGE', 'DT', 'DT', 'EDGE', 'LB', 'LB', 'LB', 'CB', 'CB', 'S', 'S'] as const;
/** Punting grades the tick kick operation reads (engine-core kick-op.ts). */
export const PUNT_GRADES = ['leg_strength_punt', 'hang_time', 'directional_punting', 'punt_get_off_time'] as const;

const primaryCache = new Map<string, readonly string[]>();
/**
 * The primary grades of a profile position (D13 POSITION_RELEVANCE 'p' groups): the talent census measure, less
 * `decision_risk`, which is a tendency (D4.5.1: 50 is neither careful nor bold), not a grade.
 */
function primaryGrades(profile: string): readonly string[] {
  let hit = primaryCache.get(profile);
  if (!hit) {
    const rel = generator.POSITION_RELEVANCE[profile as keyof typeof generator.POSITION_RELEVANCE] as Readonly<Record<string, string>>;
    hit = Object.entries(generator.GROUPS).filter(([g]) => rel[g] === 'p').flatMap(([, list]) => list).filter((a) => a !== 'decision_risk');
    primaryCache.set(profile, hit);
  }
  return hit;
}

const meanOf = (p: SimTeam['players'][number] | undefined, attrs: readonly string[]): number | null => {
  if (!p) return null;
  let sum = 0, n = 0;
  for (const a of attrs) { const v = p.attributes[a]; if (v !== undefined) { sum += v; n++; } }
  return n ? sum / n : null;
};

/**
 * Skill of a team's base offense or defense unit: the mean, over its eleven, of each man's primary grades for the
 * slot he plays (the D13.4.1 census measure, per slot). Null when the unit is not in the depth chart.
 */
export function unitSkill(team: SimTeam, unit: 'offense' | 'defense'): number | null {
  const ids = team.depth[unit];
  if (!ids?.length) return null;
  const profiles = unit === 'offense' ? OFFENSE_SLOT_PROFILE : DEFENSE_SLOT_PROFILE;
  let sum = 0, n = 0;
  ids.slice(0, 11).forEach((id, i) => {
    const v = meanOf(team.players.find((x) => x.playerId === id), primaryGrades(profiles[i] ?? profiles[profiles.length - 1]!));
    if (v !== null) { sum += v; n++; }
  });
  return n ? sum / n : null;
}

/** The punter's skill: the mean of his punting grades (the punt unit's kicker slot, else the plain kick unit's). */
export function punterSkill(team: SimTeam): number | null {
  const id = (team.depth['kick:punt'] ?? team.depth['kick'])?.[KICK_SLOT.kicker];
  return meanOf(team.players.find((x) => x.playerId === id), PUNT_GRADES);
}

const logit = (p: number): number => Math.log(p / (1 - p));
const expit = (x: number): number => 1 / (1 + Math.exp(-x));
/** A share moved on the logit scale. Shares at 0 or 1 stay there. */
export const shiftShare = (p: number, dLogit: number): number => (p <= 0 || p >= 1 || dLogit === 0 ? p : expit(logit(p) + dLogit));

export function matchupFor(rules: RuleSet, resolver: EngineResolver): EngineMatchupSlopes {
  const level = rules.level === 'college' ? 'college' : 'pro';
  const m = ENGINE_MATCHUP[`${level}:${resolver}`];
  if (!m) throw new Error(`engine chances: no measured matchup slopes for ${level}:${resolver}`);
  return m;
}

/** The gaps this game's rosters give the side: offense against the defense across, and punter against the table level. */
export function matchupGaps(input: Pick<GameInput, 'teams'>, side: Side, m: EngineMatchupSlopes): { readonly offense: number; readonly punter: number } {
  const own = input.teams[side], opp = input.teams[side === 0 ? 1 : 0];
  const off = unitSkill(own, 'offense'), def = unitSkill(opp, 'defense'), punter = punterSkill(own);
  return { offense: off === null || def === null ? 0 : off - def, punter: punter === null ? 0 : punter - m.rosterIss };
}

export function tableFor(rules: RuleSet, resolver: EngineResolver): EngineChanceTable {
  const level = rules.level === 'college' ? 'college' : 'pro';
  const t = ENGINE_CHANCES[`${level}:${resolver}`];
  if (!t) throw new Error(`engine chances: no measured table for ${level}:${resolver}`);
  return t;
}

const toGoBand = (t: EngineChanceTable, distanceYd: number): number => bandIndex(t.toGoBands, Math.max(1, Math.ceil(distanceYd - 1e-9)));

/** Engine conversion share at a distance: the fourth-down band, or the third-down band when that is thin. */
export function engineConvert(t: EngineChanceTable, distanceYd: number): number {
  const i = toGoBand(t, distanceYd);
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

/** The tick engine's measured blocked share of a place kick of `kickYd` (line plus 17), or of a kicked try. */
export function engineBlockShare(b: EngineKickBlocks, kind: KickKindKey, kickYd: number): number {
  if (kind === 'try_kick') return b.tryBlocked;
  const d = b.fgDistYd, v = b.fgBlocked;
  if (kickYd <= d[0]!) return v[0]!;
  for (let i = 1; i < d.length; i++) if (kickYd <= d[i]!) return v[i - 1]! + ((v[i]! - v[i - 1]!) * (kickYd - d[i - 1]!)) / (d[i]! - d[i - 1]!);
  return v[v.length - 1]!;
}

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
  const blocked = engineBlockShare(ENGINE_KICK_BLOCKS[c.rules.level === 'college' ? 'college' : 'pro'], kind, ytg + 17);
  return (1 - blocked) * ball.estimateMakeChance({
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
  const m = matchupFor(o.rules, o.resolver);
  const gaps = matchupGaps(o.input, o.side, m);
  const dConvert = (d: number): number => (m.convertLogitPerIss[toGoBand(t, d)] ?? 0) * gaps.offense;
  const dPunt = (ytg: number): number => (m.puntEndYdPerIss[bandIndex(t.puntBands, ytg)] ?? 0) * gaps.punter;
  return {
    convert: (d) => shiftShare(engineConvert(t, d), dConvert(d)),
    fieldGoal: (ytg) => (tick ? placeKickChance(o, s, ytg) : tableFieldGoal(t, o.book, ytg)),
    missedFieldGoalSpot: o.book.missedFieldGoalSpot,
    punt: (ytg) => {
      // A better punter leaves the receiver nearer his own goal; the end stays on the field.
      const end = Math.min(field - 1, Math.max(1, enginePuntEnd(t, ytg) - dPunt(ytg)));
      return ytg - end < PUNT_MIN_NET_YD ? null : field - end;
    },
    kickTry: tick ? placeKickChance(o, s, kickTryYtg, 'try_kick') : t.kickTry[0],
    twoPoint: shiftShare(t.twoPoint[0], dConvert(o.rules.num('try.two_point_snap_yardline'))),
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
