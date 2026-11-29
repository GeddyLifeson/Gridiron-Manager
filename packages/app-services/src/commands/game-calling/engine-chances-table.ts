// Measured engine last-down chances by level and resolver (engine-chances.ts reads them). Generated: each table is the
// output of the headless chances command (packages/headless/src/calibration/chances-cli.ts) over a batch of real games
// (placeholder rosters, every grade at the default level, chart callers both sides), raw counts merged with --merge.
// Shares carry their snap or kick count: [share, n]. Bands are inclusive upper bounds (null = no upper bound):
// toGoBands whole yards to go, kickBands kick distance (line plus 17), puntBands yards to the goal at the snap.
// puntEnd is the receiving team's next snap, yards from its own goal, and the punts counted.
// Re-measure when the engine's play, kick or punt model changes; the decision record's truth view moves with it.
//
// pro:reference and college:reference: 2000 games each, master seed 00000000c4a2ce01, 2026-11-29.
// pro:tick: 1200 games, college:tick: 1050 games, same master seed, ranges of 400 (350) run in parallel, 2026-11-29.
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
  'pro:reference': {"games":2000,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.6838,3542],[0.6146,3887],[0.52,3904],[0.4672,8046],[0.4011,8187],[0.3371,11820],[0.1856,11728]],"fourth":[[0.6659,1245],[0.5808,916],[0.481,605],[0.4425,818],[0.3729,547],[0.3319,696],[0.1827,914]],"fieldGoal":[[0.9724,1884],[0.9307,2093],[0.8283,1188],[0.756,1164],[0.7414,1164],[0.5931,698]],"puntEnd":[[14.5,2118],[16.2,3466],[21.5,3803],[30.8,3446],[40.1,2313],[49.5,806]],"kickTry":[0.9492,8567],"twoPoint":[0.4598,983]},
  'pro:tick': {"games":1200,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.7713,2256],[0.6767,2403],[0.5601,2544],[0.4545,4937],[0.3962,4828],[0.3109,7601],[0.2013,6986]],"fourth":[[0.7539,833],[0.6907,611],[0.5598,418],[0.4359,507],[0.3408,311],[0.3002,443],[0.1959,439]],"fieldGoal":[[0.9898,977],[0.9357,1229],[0.8942,643],[0.85,680],[0.764,695],[0.5024,412]],"puntEnd":[[15.6,1163],[15.7,2015],[20.4,2295],[28.2,2367],[36.4,1384],[45.3,571]],"kickTry":[0.9587,5905],"twoPoint":[0.5793,668]},
  'college:tick': {"games":1050,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.7635,2203],[0.6933,2520],[0.569,2608],[0.4264,5467],[0.3401,5681],[0.255,7761],[0.1696,6068]],"fourth":[[0.7366,1067],[0.6882,943],[0.5415,639],[0.3998,888],[0.3852,553],[0.2345,597],[0.1747,475]],"fieldGoal":[[0.935,954],[0.8013,1112],[0.7254,568],[0.5714,574],[0.1815,518],[0.014,428]],"puntEnd":[[15.1,1205],[16.7,2214],[23.9,2658],[30.7,2012],[41.1,1026],[48.4,499]],"kickTry":[0.9544,5110],"twoPoint":[0.5402,609]},
  'college:reference': {"games":2000,"toGoBands":[1,2,3,5,7,10,null],"kickBands":[29,39,44,49,54,null],"puntBands":[49,59,69,79,89,null],"third":[[0.7352,4094],[0.6322,4315],[0.5458,4456],[0.4547,9094],[0.3768,9377],[0.3079,12682],[0.1725,12314]],"fourth":[[0.717,1615],[0.6223,1353],[0.5073,891],[0.4276,1361],[0.3643,807],[0.2936,940],[0.1743,998]],"fieldGoal":[[0.9794,2040],[0.9307,2034],[0.8314,1050],[0.7463,1005],[0.7366,934],[0.5662,657]],"puntEnd":[[14.9,2046],[16.4,3517],[21.9,4187],[30.5,4382],[40.1,2611],[48.6,810]],"kickTry":[0.9511,8616],"twoPoint":[0.3829,922]},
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
