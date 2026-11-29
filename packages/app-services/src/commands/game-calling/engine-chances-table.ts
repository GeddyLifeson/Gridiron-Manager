// Measured engine last-down chances by level and resolver (engine-chances.ts reads them). Generated: each table is the
// output of the headless chances command (packages/headless/src/calibration/chances-cli.ts) over a batch of real games
// (placeholder rosters, every grade at the default level, chart callers both sides), raw counts merged with --merge.
// Shares carry their snap or kick count: [share, n]. Bands are inclusive upper bounds (null = no upper bound):
// toGoBands whole yards to go, kickBands kick distance (line plus 17), puntBands yards to the goal at the snap.
// puntEnd is the receiving team's next snap, yards from its own goal, and the punts counted.
// Re-measure when the engine's play, kick or punt model changes; the decision record's truth view moves with it.
//
// pro:reference and college:reference: 2000 games each, master seed 00000000c4a2ce01, 2026-11-29.
// pro:tick and college:tick: 1200 games each, same master seed, four ranges of 300 in parallel, re-measured 2026-11-29
// 17:35 UTC on branch claude/project-thread-9w1q6i (stacked on PR 505): field goal bands and punt ends now include kick
// blocks (PRs 480, 505 and the light-rush punt fix). The 13:20 notes below are the earlier tick measurement.
// Re-measured 2026-11-29 13:20 UTC on main b10f738d (after PR 410's loaded boxes and try run-pass mix, which moved
// short-yardage and two-point rates on both resolvers; the matchup check against the older table missed by that).
// Check (2026-11-29, 300 pro and 150 college tick games, another seed): the analytic make chance engine-chances.ts uses
// for tick field goals against the kicks' outcomes, by kick band, pro made/estimate 0.973/0.984, 0.941/0.941,
// 0.867/0.887, 0.858/0.845, 0.787/0.785, 0.541/0.530; college 0.896/0.897, 0.781/0.791, 0.694/0.705, 0.581/0.552,
// 0.216/0.175, 0.014/0.020.
export interface EngineChanceTable {
  readonly games: number;
  readonly toGoBands: readonly (number | null)[];
  readonly kickBands: readonly (number | null)[];
  readonly puntBands: readonly (number | null)[];
  readonly third: readonly (readonly [number, number])[];
  readonly fourth: readonly (readonly [number, number])[];
  readonly fieldGoal: readonly (readonly [number, number])[];
  readonly puntEnd: readonly (readonly [number, number])[];
  readonly kickTry: readonly [number, number];
  readonly twoPoint: readonly [number, number];
}

export const ENGINE_CHANCES: Readonly<Record<string, EngineChanceTable>> = {
  'pro:reference': {"games":2000,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.7117,3542],[0.5851,3873],[0.5047,3931],[0.4602,8185],[0.405,8240],[0.3335,11809],[0.1875,11634]],"fourth":[[0.6975,1177],[0.5867,929],[0.4789,641],[0.4524,840],[0.4038,572],[0.3179,692],[0.1797,896]],"fieldGoal":[[0.9719,1888],[0.9306,2105],[0.8222,1170],[0.7688,1142],[0.7473,1183],[0.5952,704]],"puntEnd":[[14.4,2102],[16,3534],[21.6,3930],[30.9,3447],[39.9,2333],[48.8,794]],"kickTry":[0.9494,8496],"twoPoint":[0.4573,973]},
  'pro:tick': {"games":1200,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.7332,2215],[0.6654,2439],[0.53,2551],[0.4593,4886],[0.3819,5019],[0.3046,7629],[0.1993,7165]],"fourth":[[0.7139,818],[0.6568,743],[0.517,499],[0.4214,579],[0.3848,356],[0.288,434],[0.2292,493]],"fieldGoal":[[0.9821,1172],[0.9376,1249],[0.8265,634],[0.7967,659],[0.7229,682],[0.5231,411]],"puntEnd":[[15.8,1264],[16.2,2025],[21.1,2424],[29.3,2315],[38,1178],[45.6,485]],"kickTry":[0.9461,5543],"twoPoint":[0.4429,630]},
  'college:tick': {"games":1200,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.7426,2549],[0.6566,2828],[0.5348,2977],[0.4249,6302],[0.356,6641],[0.2563,8960],[0.1669,6873]],"fourth":[[0.7402,1274],[0.6721,1165],[0.5279,841],[0.4452,986],[0.3284,606],[0.2425,697],[0.1388,526]],"fieldGoal":[[0.8939,1254],[0.7816,1282],[0.6828,681],[0.533,636],[0.1846,585],[0.0102,490]],"puntEnd":[[15.2,1386],[17.1,2420],[24,3009],[32,2298],[40.3,1118],[47.4,611]],"kickTry":[0.9416,5566],"twoPoint":[0.406,670]},
  'college:reference': {"games":2000,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.7484,4003],[0.6326,4344],[0.5445,4406],[0.4571,9211],[0.3769,9333],[0.3047,12689],[0.1725,12393]],"fourth":[[0.7329,1565],[0.6168,1323],[0.495,897],[0.4254,1340],[0.3593,846],[0.2985,918],[0.175,977]],"fieldGoal":[[0.9792,2015],[0.9279,2024],[0.8365,1064],[0.7424,1017],[0.7511,932],[0.5897,658]],"puntEnd":[[14.9,2062],[16.2,3541],[21.8,4208],[30.7,4407],[39.8,2625],[48.6,832]],"kickTry":[0.9517,8586],"twoPoint":[0.4054,920]},
};

/**
 * The engine's measured response of those chances to a matchup (thread "Add matchup effects to conversions and
 * punts"). `convertLogitPerIss`: by the table's yards-to-go bands, the shift in a conversion share's logit per ISS
 * point of the side's offense unit over the defense unit across (third and fourth downs pooled; two-point tries read
 * the 2-yard band). `puntEndYdPerIss`: yards the
 * receiver's next snap moves toward his own goal per ISS point of the punter over `rosterIss`, by the table's punt bands
 * (a punt from near midfield hardly moves: fair catches and touchbacks cap it), the roster level the table above was
 * measured at. Measured with the headless chances command's --gap mode: one side's offense and punter
 * raised by the gap, the other's lowered, defense and other units at the level, sides swapped to cancel the home edge.
 */
export interface EngineMatchupSlopes {
  readonly rosterIss: number;
  readonly convertLogitPerIss: readonly number[];
  readonly puntEndYdPerIss: readonly number[];
}

// Measured 2026-11-29 (research/tuning/matchup-chances/README.md). Conversion: --gap 5, 600 games a level on the tick
// engine (pro: two master seeds, 1200 games, averaged), 2000 on the reference resolver; band SE about 0.007 to 0.012
// (tick), 0.004 to 0.006 (reference). Punts: --gap 1 --off-gap 0 --punt-gap 15, 400 tick games a level; small negative
// bands set to 0. The reference resolver does not read the punter (measured 0.01 +- 0.02 yd per ISS).
export const ENGINE_MATCHUP: Readonly<Record<string, EngineMatchupSlopes>> = {
  'pro:tick': { rosterIss: 50, convertLogitPerIss: [0.037, 0.035, 0.027, 0.047, 0.045, 0.060, 0.089], puntEndYdPerIss: [0.01, 0.04, 0.16, 0.23, 0.25, 0.19] },
  'pro:reference': { rosterIss: 50, convertLogitPerIss: [0.030, 0.034, 0.024, 0.016, 0.016, 0.014, 0.018], puntEndYdPerIss: [0, 0, 0, 0, 0, 0] },
  'college:tick': { rosterIss: 30.4, convertLogitPerIss: [0.046, 0.039, 0.051, 0.058, 0.043, 0.057, 0.070], puntEndYdPerIss: [0, 0.08, 0.16, 0.20, 0.23, 0.23] },
  'college:reference': { rosterIss: 30.4, convertLogitPerIss: [0.029, 0.028, 0.018, 0.025, 0.019, 0.015, 0.021], puntEndYdPerIss: [0, 0, 0, 0, 0, 0] },
};

/**
 * The tick engine's measured kick block shares (J9.4.3), which the analytic make chance (ball.estimateMakeChance) does
 * not contain: a field goal or kicked try is made only if it is not blocked. `fgDistYd` are kick distances (line plus
 * 17), `fgBlocked` the blocked share at each (linear between, flat past the ends), `tryBlocked` the kicked try's.
 * Measured with scripts/kick-block-probe.ts (real captured kick snaps replayed at set distances, 1,200 kicks a point;
 * research/tuning/kick-blocks/README.md). Real (nflverse 2022-25): FG 0-29 0.43%, 30-39 1.76%, 40-49 2.26%, 50-54
 * 3.14%, 55-59 2.64%; tries 0.78%. Re-measure when the kick, protection or block model changes.
 */
export interface EngineKickBlocks {
  readonly fgDistYd: readonly number[];
  readonly fgBlocked: readonly number[];
  readonly tryBlocked: number;
}

export const ENGINE_KICK_BLOCKS: Readonly<Record<'pro' | 'college', EngineKickBlocks>> = {
  // Branch claude/project-thread-vbu2tr committed values (fg.launchDeg 33.5, launchPerYd 0.7, launchMinDeg 32.5, block.b0 -2.4).
  pro: { fgDistYd: [20, 25, 30, 35, 40, 45, 50, 55], fgBlocked: [0.0025, 0.005, 0.01, 0.0092, 0.0192, 0.0333, 0.0325, 0.03], tryBlocked: 0.0075 },
  // Same values, college_2026 rules, measured on branch claude/project-thread-p8uj0r (2026-11-29). College real rates by
  // distance are not yet sourced; this is the engine's own response, which is what the truth view needs.
  college: { fgDistYd: [20, 25, 30, 35, 40, 45, 50, 55], fgBlocked: [0.0142, 0.0108, 0.0142, 0.0158, 0.02, 0.0325, 0.0367, 0.0392], tryBlocked: 0.0142 },
};
