// Ball carrier model tuning constants (bible J8, work package WP-21).
//
// Basis 'bible' means J8 (or J6.6 for the contact window) states the number as a starting value; J8
// itself calls every one of them a starting value or Assumption to be fitted. Basis 'assumption'
// means this module's author chose the number because the leaf gives a direction and no size.
// NO ROW HERE IS A MEASURED FOOTBALL FACT. The measured rates J8 cites (rushing quantiles, explosive
// run rates, yards after catch, screen gains) are TARGETS that constrain these rows through
// calibration (J15, Q2); they are named in `constrainedBy` and never typed into the model as outputs.
import type { ParamFile, ParamTable, RuleKeyManifest } from '@gm/schema';
import { defineParams, fastParams, type ParamRow } from '../tick/param-util.ts';

const VISION = 'J8.1.1 acceptance (vision 70 takes the cutback at least twice as often as vision 30)';
const READ = 'J8.2.1 acceptance (85% correct read at vision 60); rushing direction 38/26/36 (1 of 3)';
const QUANT = 'J8.2.2 rushing quantiles -2, 0, 1, 3, 6, 11, 14, 29 and mean 4.52 (1 of 3; mean Conflict)';
const EXPLOSIVE = 'J8.5.1 runs of 10+ yd 11.7%, 20+ yd 2.5% (1 of 3)';
const MOVES = 'J8.3.1 acceptance (missed tackles rise with elusiveness in space and power head-on); no measured target (R37)';
const SECURE = 'J8.4.1 acceptance (ball-security instruction lowers fumbles and yards slightly)';
const CLOCK = 'J8.4.2 acceptance (85% in bounds when the rule is set and practiced)';
const SLIDE = 'J8.4.3 acceptance (QB hits per scramble fall by half with protection on)';
const YAC = 'J8.6.1 mean yards after catch 5.2 (1 of 3); depth table in research/play-calibration';
const RETURN_SPREAD = 'real returner spread: punt return 1.44 yd and kickoff return 2.05 yd per sd, muff 0.10 logit per sd (nflverse play-by-play 2018-2025, 1 of 3)';
const RETURN = 'J8.6.2 punt return average 9.4 yd (2 of 3); fair catch share (open question)';
const SCREEN = 'J8.3.2 acceptance; screens 5.46 yd per attempt (1 of 3)';
const TACKLE = 'J6.6.1 acceptance (rushing quantiles and yards after catch)';
const STRUCT = 'none: structural';
const RUNSPREAD = 'real team-season yards per carry sd 0.33 offense and 0.33 defense, about +1.5 ypc per 25 points of margin (research/tuning/margins.md section 7, 1 of 3); rushing quantiles and mean (J15.4.1)';

const ROWS = [
  // Ruling 2026-11-26: share of the chasing eleven's reading grades set against the carrier's vision and patience.
  ['oppose.visionShare', 1, 0, 1, 'ratio', 'assumption', 'J8.1.1', 'equal rosters at 25, 40, 50 and 75: yards per carry do not move with the level'],
  // Margins pass 27: the part of that reference taken from the carrier's own eleven instead of the chasing one (0: chasing alone).
  ['oppose.visionFieldShare', 1, 0, 1, 'ratio', 'assumption', 'J8.1.1', 'equal rosters at 25, 40, 50 and 75: yards per carry do not move with the level'],
  // J8.1.1 look-ahead
  ['look.lanes', 11, 9, 13, 'count', 'bible', 'J8.1.1', VISION],
  ['look.fanDeg', 150, 120, 180, 'deg', 'bible', 'J8.1.1', VISION],
  ['look.horizonBaseS', 0.7, 0.4, 1.0, 's', 'bible', 'J8.1.1', VISION],
  ['look.horizonPerZS', 0.15, 0, 0.3, 's/z', 'bible', 'J8.1.1', VISION],
  ['look.horizonMinS', 0.4, 0.2, 0.6, 's', 'bible', 'J8.1.1', VISION],
  ['look.horizonMaxS', 1.3, 1.0, 1.6, 's', 'bible', 'J8.1.1', VISION],
  ['look.accountBase', 3, 2, 4, 'count', 'bible', 'J8.1.1', VISION],
  ['look.accountPerZ', 1, 0, 2, 'count/z', 'bible', 'J8.1.1', VISION],
  ['look.accountMin', 2, 1, 3, 'count', 'bible', 'J8.1.1', VISION],
  ['look.accountMax', 6, 4, 8, 'count', 'bible', 'J8.1.1', VISION],
  ['look.noiseBaseYd', 1.5, 0.5, 3, 'yd', 'bible', 'J8.1.1', VISION],
  ['look.noisePerZYd', 0.3, 0, 0.6, 'yd/z', 'bible', 'J8.1.1', VISION],
  ['look.noiseFloorYd', 0.3, 0.1, 0.6, 'yd', 'bible', 'J8.1.1', VISION],
  ['look.gainPerYd', 1.0, 0.5, 1.5, 'score/yd', 'bible', 'J8.1.1', QUANT],
  ['look.threatYd', 3.0, 1, 6, 'yd', 'bible', 'J8.1.1', QUANT],
  ['look.crowdYd', 0.5, 0, 1.5, 'yd', 'bible', 'J8.1.1', QUANT],
  ['look.crowdRadiusYd', 1.0, 0.5, 2, 'yd', 'bible', 'J8.1.1', QUANT],
  // A defender "can reach the path" when he gets within this distance of a projected point no later than the carrier does.
  ['lane.reachSlackYd', 1.0, 0.5, 2, 'yd', 'assumption', 'J8.1.1', QUANT],
  // J8.1.1 self-preservation (MA-70): a lane that leaves the field within `hitAvoidOutYd` gets this bonus when a
  // defender with a clear hit arrives within `hitAvoidS`, scaled down by toughness (competitiveness until D holds toughness).
  ['lane.hitAvoid', 8.0, 0, 12, 'yd', 'assumption', 'J8.1.1', CLOCK],
  ['lane.hitAvoidS', 0.5, 0.2, 1.0, 's', 'assumption', 'J8.1.1', CLOCK],
  ['lane.hitAvoidOutYd', 2.5, 0.5, 4, 'yd', 'assumption', 'J8.1.1', CLOCK],
  ['lane.hitAvoidToughPerZ', 0.2, 0, 0.5, 'ratio/z', 'assumption', 'J8.1.1', CLOCK],
  ['look.pathSamples', 4, 2, 8, 'count', 'assumption', 'J8.1.1', STRUCT],
  // Half-angle of the vision cone around his heading; defenders outside it are not counted.
  ['look.coneHalfDeg', 100, 70, 135, 'deg', 'assumption', 'J8.1.1', VISION],
  ['look.screenS', 0.4, 0.2, 0.6, 's', 'bible', 'J8.1.1', VISION],
  // A low-vision back behind the line misses defenders the line screens: the depth band that counts as "behind the line".
  ['look.screenDepthYd', 1.0, 0, 3, 'yd', 'assumption', 'J8.1.1', VISION],
  // Projection: a hard cut keeps cos(angle) of his speed, floored here (J2.1.3 cut cost, simplified for scoring only).
  ['look.cutKeepMin', 0.35, 0.1, 0.6, 'share of speed', 'assumption', 'J8.1.1', VISION],
  // A lane that crosses the sideline ends there; it loses this much more (the yards and the play given up) unless the plan wants him out.
  ['look.outOfBoundsYd', 0, -2, 6, 'yd', 'assumption', 'J8.4.2', CLOCK],
  // J8.3.2: chance a blocker ahead makes the block on a threat he can reach first (open-field blocking against shedding).
  ['block.beta0', 0.4, -1, 2, 'logit', 'assumption', 'J8.3.2', SCREEN],
  ['block.perZ', 0.6, 0, 1.5, 'logit/z', 'assumption', 'J8.3.2', SCREEN],
  // Steering: the intent's target sits this far along the chosen heading.
  ['look.aimYd', 5, 2, 10, 'yd', 'assumption', 'J8.1.1', STRUCT],

  // J8.2.1 track and read
  ['read.pressS', 0.45, 0.2, 0.9, 's', 'assumption', 'J8.2.1', READ],
  // Part 32: he presses under control ("slow to, fast through"). Real backs cross the line at 4.8 yd/s (median 4.76,
  // 2017 tracking, one public game) against 7.0 for a sim back pressing flat out. Calibration value (1 of 3).
  // Part 45: 0.7 -> 0.5 with lang mesh.approachEffort 0.55 (backs reached the line ~0.7 s early).
  ['read.pressEffort', 0.5, 0.4, 1, 'ratio', 'assumption', 'J8.2.1', READ],
  // Gap runs (F4.4 power, counter): the back reads the play-side end against the kick-out block (F8.6.1), so he keeps
  // pressing past his press time until the kick-out man has hit his target, for at most this long. Default 0: part 38
  // measured that any wait got him tackled in the hole (0.6 s: power 4.12 -> 3.02 ypc; holding short: stuff 42%),
  // because the kick-out man is late to the end. Kept for when the pull timing is fixed. Assumption.
  ['read.gapWaitS', 0, 0, 1.5, 's', 'assumption', 'J8.2.1', READ],
  // J8.2.1 step 2 and F4 ("a press distance he must hold the track", "slow to the hole and fast through it"): on inside
  // zone tracks the press is a distance. He presses under control until he is this close behind the line, for at most
  // pressMaxS from the handoff, on tracks aimed within pressInsideYd of the ball. Part 46: backs crossed the line at
  // 6.4 yd/s and 1.18 s after the handoff (real 4.8 yd/s, 1.3-1.4 s, 2017 tracking, one game: 1 of 3). Calibration values.
  ['read.pressDepthYd', 0.5, 0, 99, 'yd', 'assumption', 'J8.2.1', READ],
  ['read.pressMaxS', 1.5, 0.3, 3, 's', 'assumption', 'J8.2.1', READ],
  ['read.pressInsideYd', 2.5, 0, 10, 'yd', 'assumption', 'J8.2.1', READ],
  // ...and reads it once the block has been on this long, when the end's leverage on it shows. Assumption.
  ['read.gapSettleS', 0.3, 0, 1, 's', 'assumption', 'J8.2.1', READ],
  ['read.pressPerZ', 0.1, 0, 0.3, 'ratio/z', 'bible', 'J8.2.1', READ],
  ['read.designedBonusYd', 3.0, 0.5, 6, 'yd', 'assumption', 'J8.2.1', READ],
  ['read.fadeS', 0.5, 0.2, 1.0, 's', 'bible', 'J8.2.1', READ],
  // Penetration: a free defender this close in the backfield before the read ends the press at once.
  ['read.penetrationYd', 2.0, 1, 4, 'yd', 'assumption', 'J8.2.1', READ],
  // J8.2.1 (MA-70): the bang, bend or bounce choice point sits this far past the aim point.
  ['choice.pointYd', 3, 1, 5, 'yd', 'assumption', 'J8.2.1', READ],
  ['read.recogBeta0', 1.4, 0, 3, 'logit', 'assumption', 'J8.2.1', READ],
  ['read.recogPerZ', 0.8, 0, 2, 'logit/z', 'assumption', 'J8.2.1', READ],
  ['read.recogKnowledge', 0.6, 0, 2, 'logit per unit knowledge', 'assumption', 'J8.2.1', READ],

  // J8.2.2 style and instructions
  ['style.tempBaseYd', 0.8, 0.4, 1.5, 'yd', 'bible', 'J8.2.2', QUANT],
  ['style.tempPerZYd', 0.15, 0, 0.3, 'yd/z', 'bible', 'J8.2.2', QUANT],
  ['style.tempMinYd', 0.2, 0.1, 0.4, 'yd', 'bible', 'J8.2.2', QUANT],
  ['style.bounceYd', 0.5, 0, 1.5, 'yd per tenth of a second', 'bible', 'J8.2.2', QUANT],
  ['style.bounceCreativityPerZ', 0.2, 0, 0.5, 'ratio/z', 'bible', 'J8.2.2', QUANT],
  ['style.bounceMaxEdgeTenths', 10, 3, 20, 'tenths of a second', 'assumption', 'J8.2.2', QUANT],
  // A lane counts as "outside" when it is at least this far off straight upfield.
  ['style.outsideDeg', 40, 25, 60, 'deg', 'assumption', 'J8.2.2', READ],
  ['style.shortYardageYd', 3.0, 1, 6, 'yd', 'assumption', 'J8.2.2', QUANT],
  ['style.sticksYd', 4.0, 1, 8, 'yd', 'assumption', 'J8.2.2', QUANT],

  // J8.3.1 moves
  ['move.windowMinS', 0.3, 0.2, 0.4, 's', 'bible', 'J8.3.1', MOVES],
  ['move.windowMaxS', 0.5, 0.4, 0.7, 's', 'bible', 'J8.3.1', MOVES],
  ['move.tempYd', 0.5, 0.2, 1.0, 'yd', 'bible', 'J8.3.1', MOVES],
  ['move.beta0', 0.0, -1, 1, 'logit', 'assumption', 'J8.3.1', MOVES],
  // Moved with contest.tackle.beta1 (0.6 * 0.35 / 0.5): the move contest and the tackle read the same pair of
  // players, and together they are fitted to the real spread of missed and broken tackle rates (see that row).
  ['move.beta1', 0.42, 0.2, 1.2, 'logit/z', 'assumption', 'J8.3.1', MOVES],
  ['move.brokeDown', -0.8, -2, 0, 'logit', 'assumption', 'J8.3.1', MOVES],
  ['move.room', 0.6, 0, 1.5, 'logit', 'assumption', 'J8.3.1', MOVES],
  ['move.winYd', 3.0, 1, 6, 'yd', 'assumption', 'J8.3.1', MOVES],
  ['move.cutCostYd', 1.0, 0, 2, 'yd', 'assumption', 'J8.3.1', MOVES],
  ['move.spinCostYd', 1.0, 0, 2, 'yd', 'assumption', 'J8.3.1', MOVES],
  ['move.spinS', 0.3, 0.2, 0.5, 's', 'bible', 'J8.3.1', MOVES],
  ['move.spinFumble', 0.5, 0, 1.5, 'logit', 'assumption', 'J8.3.1', MOVES],
  ['move.stiffArmFumble', 0.4, 0, 1.5, 'logit', 'assumption', 'J8.3.1', MOVES],
  ['move.stiffArmCostYd', 0.3, 0, 1, 'yd', 'assumption', 'J8.3.1', MOVES],
  ['move.armPerIn', 0.05, 0, 0.15, 'z per inch of height', 'assumption', 'J8.3.1', MOVES],
  ['move.shoulderMomentum', 0.25, 0, 0.6, 'ratio', 'assumption', 'J8.3.1', MOVES],
  ['move.shoulderYd', 1.0, 0, 2, 'yd', 'assumption', 'J8.3.1', MOVES],
  ['move.shoulderPerZYd', 0.6, 0, 1.5, 'yd/z', 'assumption', 'J8.3.1', MOVES],
  ['move.speedThroughYd', 3.0, 0, 6, 'yd', 'assumption', 'J8.3.1', MOVES],
  ['move.hurdleYd', 1.0, 0, 3, 'yd', 'assumption', 'J8.3.1', MOVES],
  ['move.hurdleCostYd', 2.0, 0.5, 4, 'yd', 'assumption', 'J8.3.1', MOVES],
  // Room to cut: open space within this many yards to either side counts as full room.
  ['move.roomYd', 3.0, 1.5, 5, 'yd', 'assumption', 'J8.3.1', MOVES],

  // J8.4.1 traffic and ball security
  ['secure.trafficYd', 2.0, 1, 3, 'yd', 'bible', 'J8.4.1', SECURE],
  ['secure.trafficCount', 2, 2, 3, 'count', 'bible', 'J8.4.1', SECURE],
  ['secure.coverZ', 0.6, 0, 1.5, 'z', 'assumption', 'J8.4.1', SECURE],
  ['secure.instructionZ', 0.4, 0, 1.0, 'z', 'assumption', 'J8.4.1', SECURE],
  // Covering the ball costs him the speed of a two-hand carry.
  ['secure.instructionSpeed', 0.97, 0.9, 1, 'share of speed', 'assumption', 'J8.4.1', SECURE],
  // Hit energy arrives from kinematics.contactNumbers in typical open-field tackles (1.0); this caps it.
  ['secure.maxHitEnergyRel', 4, 2, 8, 'ratio', 'assumption', 'J6.7.1', SECURE],

  // J8.4.2 situation rules
  ['aware.beta0', 1.5, 0, 3, 'logit', 'bible', 'J8.4.2', CLOCK],
  ['aware.perZ', 0.6, 0, 1.5, 'logit/z', 'bible', 'J8.4.2', CLOCK],
  ['aware.practiced', 0.8, 0, 2, 'logit', 'bible', 'J8.4.2', CLOCK],
  ['aware.doNotScoreBeta0', 0.5, -1, 2, 'logit', 'assumption', 'J8.4.2', CLOCK],
  ['aware.sidelineTermYd', 6, 2, 12, 'yd', 'assumption', 'J8.4.2', CLOCK],
  ['aware.sidelineZoneYd', 3, 1, 5, 'yd', 'bible', 'J8.4.2', CLOCK],
  // "Get down short of the goal line": he goes down this far short.
  ['aware.downShortYd', 1, 0.5, 2, 'yd', 'bible', 'J8.4.2', CLOCK],
  // Clock-killing carrier goes down in bounds when a tackler is this close in time.
  ['aware.goDownS', 0.4, 0.2, 0.8, 's', 'assumption', 'J8.4.2', CLOCK],

  // J8.4.3 slides
  ['slide.threatS', 0.6, 0.3, 1.0, 's', 'bible', 'J8.4.3', SLIDE],
  ['slide.leverageYd', 2, 1, 3, 'yd', 'bible', 'J8.4.3', SLIDE],
  ['slide.competeBeta0', 0, -2, 2, 'logit', 'assumption', 'J8.4.3', SLIDE],
  ['slide.competePerZ', 0.8, 0, 2, 'logit/z', 'assumption', 'J8.4.3', SLIDE],

  // J8.6.1 after the catch
  ['yac.turnMinS', 0.2, 0.1, 0.3, 's', 'bible', 'J8.6.1', YAC],
  ['yac.turnMaxS', 0.5, 0.4, 0.7, 's', 'bible', 'J8.6.1', YAC],
  // In stride: moving within this angle of upfield at the catch.
  ['yac.inStrideDeg', 45, 20, 70, 'deg', 'assumption', 'J8.6.1', YAC],
  ['yac.inStrideMinYps', 3, 1, 6, 'yd/s', 'assumption', 'J8.6.1', YAC],

  // J8.6.2 returns
  ['ret.fairCatchS', 0.35, 0.2, 1.2, 's', 'assumption', 'J8.6.2', RETURN + '; fair catches 27.9% of punts, returned 43.0% (nflverse 2022-2024). J8.6.2 states 0.8, set before the punt team covered; fitted with gunners running'],
  // A kicked ball can be caught at or below this height.
  ['ret.catchHeightYd', 1.2, 0.8, 1.6, 'yd', 'assumption', 'J8.6.2', RETURN],
  ['ret.touchGapYd', 0.3, 0.1, 0.6, 'yd', 'assumption', 'J8.6.2', STRUCT],
  ['ret.muffBeta0', -4.0, -6, -2, 'logit', 'assumption', 'J8.6.2', RETURN],
  // Real fumbles per punt fielded differ between returners by about 0.10 logit per sd (nflverse play-by-play
  // 2018 to 2025, 248 returner-seasons, reliability 0.01; kickoffs show none): muffs are nearly all luck. Was -0.5.
  ['ret.muffPerZ', -0.1, -1.5, 0, 'logit/z', 'assumption', 'J8.6.2', RETURN_SPREAD],
  ['ret.muffCrowd', 0.6, 0, 1.5, 'logit', 'assumption', 'J8.6.2', RETURN],
  // A returner's vision grade is multiplied by this before it sets his look horizon, defenders accounted and lane
  // noise (the run-vision formulas). At 1.0 one z was worth 3.4 yd per punt return and 4.4 per kickoff return;
  // real returners differ by 1.4 and 2.0 yd per sd (nflverse play-by-play 2018 to 2025, 1 of 3).
  ['ret.visionZScale', 0.55, 0.1, 1, 'ratio', 'assumption', 'J8.6.2', RETURN_SPREAD],
  ['ret.callSideYd', 1.5, 0, 4, 'yd', 'assumption', 'J8.6.2', RETURN],
  ['ret.landmarkYd', 15, 5, 30, 'yd', 'assumption', 'J8.6.2', RETURN + '; how far upfield of the catch the called return\'s landmark is'],
  ['ret.landmarkWidthYd', 8, 0, 20, 'yd', 'assumption', 'J8.6.2', RETURN + '; how far toward the called side the landmark is'],

  // J6.6.1 contact (the carrier module runs the tackle contest on bodies)
  ['tackle.windowS', 0.3, 0.2, 0.5, 's', 'bible', 'J6.6.1', TACKLE],
  // The gap between body circles a tackler can reach across with his arms. At 0.15 a tackler had to run into the
  // carrier's body, and a carrier who passed at arm's length was never touched (runs averaged over 10 yards).
  ['tackle.contactGapYd', 0.6, 0, 1.0, 'yd', 'assumption', 'J6.6.1', STRUCT],
  // How far past arm's length a free tackler leaves his feet for a carrier who is going by him (the gap opening). The
  // attempt is a lunge (J6.6.1 angle loss). Design value: a diving tackler's body and arms add about a yard to his reach.
  // How hard two tangled bodies decelerate after a made tackle (falling and sliding to the turf). Design value: about
  // 0.8 g. At 6 the pair leaving a hit at 4 yd/s goes 1.3 yd further.
  ['tackle.slideDecelYps2', 6, 3, 15, 'yd/s2', 'assumption', 'J2.6.1', EXPLOSIVE],
  // How long the pair keeps that shared speed while the tackler wraps and brings him down, before they fall. Design value.
  ['tackle.wrapS', 0.6, 0, 1, 's', 'assumption', 'J2.6.1', EXPLOSIVE],
  // How far past the line of scrimmage a made tackle has to be before the slide counts. At 1 (the J6.6.2 pile zone) gains
  // of 0 to 2 yd piled up and the median run fell to 2.2 (real 3); at 0 a back met by one tackler a step behind the line
  // while running downhill at 5.6 yd/s fell 0.3 yd, and runs ended at -1 and 0 yd far too often (part 34, 384 pro games:
  // -1 yd 9.3%, 0 yd 11.3%, stuffed 26% against nflverse 2022-24 4.0-4.1%, 9.0%, 18.1-18.9%). At -5 the slide counts
  // wherever one man makes the tackle: momentum decides (a penetrator coming at him leaves no forward speed), and a
  // crowded line is the J6.6.2 pile, which has its own rule. Stuffed 19.1%, -1 yd 6.1%, yards after contact 2.81 (PFF 2.57-2.95).
  ['tackle.slideFromYd', -5, -5, 3, 'yd', 'assumption', 'J6.6.2', EXPLOSIVE],
  ['tackle.lungeGapYd', 1.1, 0.6, 2.0, 'yd', 'assumption', 'J6.6.1', EXPLOSIVE],
  // J6.3.1 gap control, the shed: a run defender holding his gap in a block must get off it to tackle the carrier.
  // logit = beta0 + beta1 (his run-defense mix - the blocker's run-block mix, z) - betaA * block advantage. Before
  // this every defender under the gap-control line tackled straight from the block, which made 9 of 10 tackles
  // behind the line and left the run game deaf to blocking (research/tuning/margins.md section 8).
  // Part 4 (2026-11-29): 27% at A 0, 13% at A 0.3, 88% at A -1 (J6.3.1: he controls his gap, a beaten block frees
  // him). The old 83% at A 0 let blocked linemen make 68% of inside-run tackles (real 35%, nflverse 2023-24).
  // Part 10: -1 -> -1.3 with the wider run-block spread (contest runBlock.sigma 0.70), which frees more men by itself.
  // Part 13: -1.3 -> -0.5 when contest runBlock.sigma went back to the J6 0.40 (one-gap multiplier 1.5), then -> +0.5 when
  // the run work moved onto main without the position-body refit (main's contest tackle.beta0 1.7 misses more tackles in
  // the open field): a held man gets off at the carrier 62% of the time at A 0. Pro 64 games 4.82 ypc, stuff 19%, 10+ 9.6%,
  // 20+ 3.7%; college 5.22, 18%. Main before the run work: 4.35, 15%, 8.0% (research/run-game/inside-runs.md Part 13).
  // Part 30 (2026-12-01): +0.5 -> -0.35 with contest tackle angle/momentum/space softened and runZone insideZ -0.6 / wideZ -1: run tacklers
  // DL 52 / LB 33 / DB 14 -> 43 / 37 / 18 (real inside runs 35/36/25, nflverse 2023-24, 1 of 3); 10+ 6.3 -> 7.9%; ypc 3.84 -> 4.40.
  // Part 32: -0.35 -> -2.2 once backs mesh and press at real speed (blocks must hold for a back who reaches the line
  // at 1.9 s, not 1.6 s). 128 pro games: 4.37 ypc, 2+ yd losses 5.7% (real 5.3), 10+ 9.4% (10.6).
  // Part 50: -2.2 -> -2.8. 35% of runs were first hit behind the line (2017 tracking 19%, 1 of 3), 72% of them by a DL,
  // half of whom shed while still held. 384 pro games: stuff 22 -> 19.5% (nflverse 2023-24 designed runs 18.8-19.1%),
  // yards buckets <=0/1-3/4-6/7-9/10-14/15+ 21.8/39.1/22.8/8.0/4.4/3.9 -> 20.1/37.0/24.2/9.3/4.8/4.7 (real 19/37/23.5/10.3/6.0/4.4).
  // Raises inside zone 4.08 -> 4.8 (PFF 3.9-4.1, 2 of 3) and 20+ runs 2.9 -> 3.3% (real 2.2%): the long tail is next.
  // Part 54: -2.8 -> -3.6 with the run-block release (tickResolver.interact.pastHoldS): a lineman held in his block sheds
  // less, and one the carrier has run past comes off it to chase. Stuff 20 -> 18% (nflverse 2022-24 inside runs 17.5%).
  ['shed.beta0', -3.6, -5, 3, 'logit', 'assumption', 'J6.3.1', RUNSPREAD],
  ['shed.beta1', 1.0, 0, 2, 'logit/z', 'assumption', 'J6.3.1', RUNSPREAD],
  ['shed.betaA', 3, 0, 4, 'logit/A', 'assumption', 'J6.3.1', RUNSPREAD],
  // J6.3.1 "a defender controls a gap when his body is in it": a blocked defender holds the carrier's gap only when
  // the carrier is on the defender's side of the blocker, or within this far of the blocker's line either way (an
  // arm across the blocker). Before this every blocked defender under the gap-control line held every gap, so a
  // back cutting off a block his lineman had sealed was tackled by the sealed man (inside runs hit behind the line
  // half the time).
  ['shed.gapReachYd', 0.5, 0, 1.5, 'yd', 'assumption', 'J6.3.1', RUNSPREAD],
  ['shed.retryS', 0.4, 0.1, 1.5, 's', 'assumption', 'J6.3.1', RUNSPREAD],
  ['tackle.missDownS', 0.8, 0.3, 1.5, 's', 'assumption', 'J6.6.1', EXPLOSIVE],
  ['tackle.brokenDownS', 0.4, 0.1, 1.0, 's', 'assumption', 'J6.6.1', EXPLOSIVE],
  // Square approach: angle quality is the cosine of the angle between the tackler's velocity and the line to the carrier, mapped to 0 to 1.
  ['tackle.breakdownYps', 4.0, 2, 6, 'yd/s', 'assumption', 'J2.3.4', TACKLE],
  ['tackle.standingAngleQuality', 0.8, 0.5, 1, 'angle quality', 'assumption', 'J6.6.1', TACKLE],
  ['tackle.momentumRatioMax', 3, 1.5, 6, 'ratio', 'assumption', 'J2.6.1', TACKLE],
  ['tackle.sidelineYd', 1.0, 0.5, 2, 'yd', 'bible', 'J6.6.1', CLOCK],
  ['tackle.secondHitterYd', 1.5, 0.5, 3, 'yd', 'assumption', 'J6.7.1', SECURE],
  // Fumble launch: the ball leaves at this share of the carrier's velocity.
  ['fumble.launchShare', 0.5, 0, 1, 'ratio', 'assumption', 'J6.7.2', STRUCT],
  ['fumble.launchUpYps', 1.0, 0, 3, 'yd/s', 'assumption', 'J6.7.2', STRUCT],
  ['fumble.handHeightYd', 1.0, 0.6, 1.4, 'yd', 'assumption', 'J6.7.2', STRUCT],
  // A loose ball can be gathered at or below this height.
  ['recover.heightYd', 0.6, 0.2, 1.2, 'yd', 'assumption', 'J6.7.2', STRUCT],
  // Below this ball speed a recovery is a fall on it; above, a scoop.
  ['recover.retryS', 0.3, 0.1, 0.8, 's', 'assumption', 'J6.7.2', STRUCT],
  ['recover.fallBelowYps', 2.0, 0.5, 5, 'yd/s', 'assumption', 'J6.7.2', STRUCT],
] as const satisfies readonly ParamRow[];

export type CarrierParamName = (typeof ROWS)[number][0];
export type CarrierParams = Readonly<Record<CarrierParamName, number>>;

export const PARAMS: ParamFile = defineParams('carrier', '0.1.0', ROWS);

const RESOLVED = new WeakMap<ParamTable, CarrierParams>();
/** Resolve once per play, never inside the tick. */
export function carrierParams(t: ParamTable): CarrierParams {
  // A parameter table never changes, so its rows are read once per table, not once per play (G-97).
  const hit = RESOLVED.get(t);
  if (hit !== undefined) return hit;
  const out: Record<string, number> = {};
  for (const row of ROWS) out[row[0]] = t.num(`carrier.${row[0]}`);
  const fast = fastParams(out) as CarrierParams;
  RESOLVED.set(t, fast);
  return fast;
}

/** Rule keys read. None yet: the dead-ball rules for slides and contact are applied by B3 to the events this module emits. */
export const RULE_KEYS: RuleKeyManifest = [];
