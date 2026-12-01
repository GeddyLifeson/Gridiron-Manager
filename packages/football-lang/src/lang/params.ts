// Tuning constants of the assignment language (plans/engine-build-plan.md, "Tuning constants").
// None is a rule value. Each threshold says how a perceived picture is turned into a yes or no for
// a condition, or how an action aims. A value the bible states as a starting value cites its leaf;
// every other value is an assumption and is marked so (never presented as a fact).
import type { ParamFile, ParamTable, TuningParam } from '@gm/schema';

const p = (name: string, value: number, min: number, max: number, unit: string, leaf: string, basis: 'bible' | 'assumption' = 'assumption'): TuningParam =>
  ({ name: `lang.${name}`, value, min, max, unit, belongsTo: 'football-lang.lang', basis, leaf, constrainedBy: 'Q3.2', status: 'starting' });

export const PARAMS: ParamFile = {
  module: 'football-lang.lang',
  version: '1',
  params: [
    p('decide.hysteresisTicks', 2, 1, 5, 'tick', 'J4.4.1', 'bible'),
    p('path.passRadiusYd', 0.6, 0.2, 1.5, 'yd', 'J2.5.1', 'bible'),
    p('path.extendYd', 15, 5, 40, 'yd', 'J2.5.1'),
    p('arrive.radiusYd', 1.0, 0.3, 2.5, 'yd', 'J4.1.2'),
    p('release.verticalDepthYd', 5, 2, 10, 'yd', 'J4.1.2'),
    p('release.flatDepthYd', 3, 1, 6, 'yd', 'J4.1.2'),
    p('release.lateralSpeedYps', 2, 0.5, 5, 'yd_per_s', 'J4.1.2'),
    p('release.blockSpeedYps', 1.5, 0.3, 4, 'yd_per_s', 'J4.1.2'),
    p('release.decideS', 0.6, 0.2, 1.5, 's', 'J4.1.2'),
    p('leverage.marginYd', 0.5, 0.1, 2, 'yd', 'J5.2.2', 'bible'),
    p('zone.halfWidthYd', 5, 2, 12, 'yd', 'J4.1.2'),
    p('zone.halfDepthYd', 5, 2, 12, 'yd', 'J4.1.2'),
    p('box.halfWidthYd', 5, 3, 8, 'yd', 'J4.1.2'),
    p('box.depthYd', 6, 3, 9, 'yd', 'J4.1.2'),
    p('front.onLineDepthYd', 1.5, 0.5, 3, 'yd', 'J4.1.2'),
    p('fill.depthYd', 1, 0, 3, 'yd', 'J4.2.2'),
    p('fill.lateralYd', 2, 0, 5, 'yd', 'J4.2.2'),
    p('fill.releaseYd', 1, 0, 3, 'yd', 'J4.2.2'),
    p('force.depthYd', 1, -2, 4, 'yd', 'F8.6.2'),
    // F8.6.2 rule 4 on a run going outside: a box defender filling before the ball reaches the line flows inside-out to a
    // point scrape.insideYd inside where the ball will be in scrape.leadS. Design values (Assumption).
    p('scrape.leadS', 1, 0, 3, 's', 'F8.6.2'),
    p('scrape.insideYd', 2, 0, 6, 'yd', 'F8.6.2'),
    p('force.lateralYps', 4, 1, 10, 'yd_per_s', 'F8.6.2'),
    p('fit.penetrateYd', 1.5, 0, 4, 'yd', 'F8'),
    p('front.headUpYd', 0.175, 0.05, 0.4, 'yd', 'J5.2.2'),
    p('front.shadeYd', 0.525, 0.2, 0.9, 'yd', 'J5.2.2'),
    p('front.gapYd', 1.0, 0.5, 2, 'yd', 'J5.2.2'),
    p('front.walkedUpDepthYd', 2.5, 1.5, 4, 'yd', 'J4.1.2'),
    p('front.engageRangeYd', 1.5, 0.5, 3, 'yd', 'J4.1.2'),
    p('front.holdUpLeadYd', 1.5, 0.5, 4, 'yd', 'J4.1.3'),
    p('read.moveSpeedYps', 1.0, 0.3, 3, 'yd_per_s', 'J4.1.2'),
    p('safety.deepDepthYd', 10, 7, 15, 'yd', 'J4.1.2'),
    p('pocket.halfWidthYd', 4, 2, 7, 'yd', 'J4.1.2'),
    p('qb.scrambleSpeedYps', 3, 1, 6, 'yd_per_s', 'J4.1.2'),
    p('ball.areaRadiusYd', 5, 2, 10, 'yd', 'J4.1.2'),
    p('eyes.coneCos', 0.866, 0.5, 0.99, 'ratio', 'J3.1.2', 'bible'),
    p('bunch.widthYd', 3, 1.5, 5, 'yd', 'J4.1.2'),
    p('backfield.depthYd', 1.0, 0.5, 2, 'yd', 'J4.1.2'),
    p('trail.offsetYd', 1.0, 0.3, 3, 'yd', 'J4.1.3'),
    // Off coverage: how far ahead of his man's movement a defender on top plays him, and the cushion he keeps. Design values.
    p('trail.offLeadS', 1.0, 0.3, 2, 's', 'J4.1.3'),
    p('trail.offCushionYd', 2, 0.5, 5, 'yd', 'J4.1.3'),
    // A deep zone defender ranges over receivers within this lateral distance of his landmark. Design value.
    p('deepZone.halfWidthYd', 12, 5, 20, 'yd', 'J4.2.1'),
    p('shoulder.offsetYd', 0.5, 0.2, 1, 'yd', 'J4.1.3'),
    p('contain.widthYd', 2, 0.5, 5, 'yd', 'J4.1.3'),
    p('rush.trackOffsetYd', 1.5, 0.5, 4, 'yd', 'J4.1.3'),
    p('spy.depthYd', 5, 2, 9, 'yd', 'J4.1.3'),
    p('passSet.depthYd', 2, 0.5, 5, 'yd', 'J4.1.3'),
    // The point a pass blocker keeps himself in front of, and how far from the rusher's middle he stays once the
    // rusher is at his set depth (about two body radii, so the block stays in contact). Design values.
    p('passSet.pocketDepthYd', 7, 4, 10, 'yd', 'J4.1.3'),
    p('passSet.mirrorGapYd', 0.9, 0.5, 1.5, 'yd', 'J4.1.3'),
    // Field goal and try protection (protectKick, F12): a six-inch jab step down with the inside foot, the outside foot
    // never moves, the inside gap is his, and he gives no ground (USA Football, Donovan 2017; Inside The Pylon glossary,
    // Zodda 2015; research/tuning/kick-blocks/README.md). Six inches = 0.17 yd.
    p('passSet.kickStepYd', 0.17, 0, 0.5, 'yd', 'J4.1.3'),
    p('combo.holdS', 1.0, 0.3, 2.5, 's', 'J4.1.3'),
    p('chip.holdS', 0.4, 0.1, 1.2, 's', 'J4.1.3'),
    p('scan.rangeYd', 6, 3, 12, 'yd', 'J4.1.3'),
    p('climb.minDepthYd', 3, 1.5, 6, 'yd', 'J4.1.3'),
    p('align.latchS', 0.1, 0, 0.5, 's', 'J4.1.2'),
    p('climb.closingYps', 8, 3, 14, 'yd/s', 'J6.3.2'),
    p('combo.commitYd', 3, 1, 5, 'yd', 'J6.3.2'),
    p('climb.breakdownYd', 2, 0, 4, 'yd', 'J6.3.2'),
    p('combo.commitSpeedYps', 1, 0, 4, 'yd/s', 'J6.3.2'),
    p('pursue.leadS', 0.5, 0, 1.5, 's', 'J4.1.3'),
    // Longest time ahead a pursuer aims when he solves for where he can meet the carrier. Design value.
    p('pursue.maxLeadS', 3, 0.5, 6, 's', 'J4.1.3'),
    // How far ahead of the carrier he sees a pursuer plays him (what he sees is a key delay old), and the range
    // inside which he stops breaking down and goes through the man. Design values.
    p('pursue.anticipateS', 0.3, 0, 0.6, 's', 'J4.1.3'),
    p('pursue.attackYd', 3, 1, 6, 'yd', 'J4.1.3'),
    p('pursue.cutbackYd', 2, 0.5, 5, 'yd', 'J4.1.3'),
    // F8.6.2 rule 4: a pursuer on his own side of the line plays a ball behind it at no more than this depth into the backfield
    // until he is in tackling range (over the top, not through the blockers). Design value (Assumption).
    p('pursue.lineYd', 0.5, -1, 5, 'yd', 'F8.6.2'),
    // Over the top he comes no more than pursue.overTopDropYd closer to the line than he is while the ball is behind it:
    // he runs flat above the blockers' backs, not down into them (perimeter runs part 8). Design value (Assumption).
    p('pursue.overTopDropYd', 1, 0, 99, 'yd', 'F8.6.2'),
    p('kick.clearanceYd', 10, 4, 20, 'yd', 'J4.1.3'),
    p('pull.kickScanYd', 5, 3, 7, 'yd', 'F4'),
    p('pull.blockedYd', 1.0, 0.5, 2, 'yd', 'F4'),
    // Part 43 (2026-12-01): a kick-out blocker with no end man within kickScan takes the next support player outside the
    // last down block within this range of the edge (F4: outside linebacker, force or rolled-down safety). Design value.
    p('pull.leadScanYd', 8, 3, 12, 'yd', 'F4'),
    p('down.reachYd', 2.0, 1, 3, 'yd', 'F4'),
    p('crack.depthYd', 9, 4, 14, 'yd', 'F4.6.1'),
    // Part 37 (2026-12-01): spill and box against a pulling or lead blocker (F8.6.1, Verified). -1 spills (attacks the
    // blocker's inside half, outside arm free, the ball bounces outside), +1 boxes (keeps the outside arm free, turns the
    // ball inside), 0 plays him as any block. The default stands in for the call's setting when the call states none:
    // spill, as the designer's puller answer for the play-side end (one puller strong side, both sides on two).
    p('fit.vsPullerShoulder', -1, -1, 1, 'side', 'F8.6.1'),
    // A blocker counts as a puller when he comes at the man from inside, in the backfield, this fast across the field.
    p('fit.pullerLateralYps', 2.5, 1, 5, 'yd_per_s', 'F8.6.1'),
    p('secure.effort', 0.85, 0.5, 1, 'ratio', 'J4.1.3'),
    // Part 32 (2026-12-01): a back on his track to the mesh runs under control, not flat out. Real 2017 tracking (NFL
    // Big Data Bowl public game KC at NE, 44 back runs): handoff 1.26 s after the snap, 4.4 yd deep, back at 4.4 yd/s;
    // the sim back sprinting took it at 0.87 s, 2.8 yd deep, 6.4 yd/s. Share of top speed is a calibration value
    // (1 of 3: one tracked game; NGS time to the line 2.69-2.80 s every season 2016-2026 is the outer check).
    // Part 45: 0.7 -> 0.55 with carrier read.pressEffort 0.5. Time to the line from the snap 1.95 -> 2.19 s (real 2.69-2.80
    // NGS 2016-26, 2.6 one tracking game; 2 of 3), handoff 0.95 -> 1.01 s (real 1.26, 1 of 3). Still short: see inside-runs.md.
    p('mesh.approachEffort', 0.55, 0.4, 1, 'ratio', 'F4'),
    p('sideline.runYd', 30, 10, 60, 'yd', 'J4.1.3'),
    p('route.sidelineRoomYd', 2, 0.5, 5, 'yd', 'J4.1.3'),
  ],
};

/** The constants read once at compile time, so the tick does no lookups (P6.3.1). */
export interface Consts {
  readonly hysteresisTicks: number; readonly passRadius: number; readonly extend: number; readonly arriveRadius: number;
  readonly verticalDepth: number; readonly flatDepth: number; readonly lateralSpeed: number; readonly blockSpeed: number; readonly releaseDecideS: number;
  readonly leverageMargin: number; readonly zoneHalfWidth: number; readonly zoneHalfDepth: number; readonly boxHalfWidth: number; readonly boxDepth: number;
  readonly onLineDepth: number; readonly fitPenetrate: number; readonly fillDepthYd: number; readonly fillLateralYd: number; readonly fillReleaseYd: number; readonly forceDepthYd: number; readonly forceLateralYps: number; readonly scrapeLeadS: number; readonly scrapeInsideYd: number; readonly headUp: number; readonly shade: number; readonly gap: number; readonly walkedUpDepth: number; readonly engageRange: number; readonly holdUpLead: number;
  readonly moveSpeed: number; readonly deepDepth: number; readonly pocketHalfWidth: number; readonly scrambleSpeed: number; readonly ballArea: number; readonly eyesConeCos: number;
  readonly bunchWidth: number; readonly backfieldDepth: number; readonly trailOffset: number; readonly offLeadS: number; readonly offCushion: number; readonly deepZoneHalfWidth: number; readonly shoulderOffset: number; readonly containWidth: number;
  readonly rushTrackOffset: number; readonly spyDepth: number; readonly passSetDepth: number; readonly passSetPocketDepth: number; readonly passSetMirrorGap: number; readonly passSetKickStep: number; readonly comboHoldS: number; readonly chipHoldS: number;
  readonly scanRange: number; readonly climbMinDepth: number; readonly alignLatchS: number; readonly climbClosingYps: number; readonly comboCommitYd: number; readonly climbBreakdownYd: number; readonly comboCommitSpeed: number; readonly pursueLeadS: number; readonly pursueMaxLeadS: number; readonly pursueAnticipateS: number; readonly pursueAttackYd: number; readonly pursueCutback: number; readonly pursueLineYd: number; readonly pursueOverTopDropYd: number; readonly kickClearance: number; readonly kickScan: number; readonly leadScan: number; readonly blockedYd: number; readonly downReach: number; readonly crackDepthYd: number;
  readonly vsPullerShoulder: number; readonly pullerLateral: number; readonly secureEffort: number; readonly meshApproachEffort: number; readonly sidelineRun: number; readonly sidelineRoom: number;
}

export function constsOf(t: ParamTable): Consts {
  const n = (name: string): number => t.num(`lang.${name}`);
  return {
    hysteresisTicks: n('decide.hysteresisTicks'), passRadius: n('path.passRadiusYd'), extend: n('path.extendYd'), arriveRadius: n('arrive.radiusYd'),
    verticalDepth: n('release.verticalDepthYd'), flatDepth: n('release.flatDepthYd'), lateralSpeed: n('release.lateralSpeedYps'), blockSpeed: n('release.blockSpeedYps'), releaseDecideS: n('release.decideS'),
    leverageMargin: n('leverage.marginYd'), zoneHalfWidth: n('zone.halfWidthYd'), zoneHalfDepth: n('zone.halfDepthYd'), boxHalfWidth: n('box.halfWidthYd'), boxDepth: n('box.depthYd'),
    onLineDepth: n('front.onLineDepthYd'), fitPenetrate: n('fit.penetrateYd'), fillDepthYd: n('fill.depthYd'), fillLateralYd: n('fill.lateralYd'), fillReleaseYd: n('fill.releaseYd'), forceDepthYd: n('force.depthYd'), forceLateralYps: n('force.lateralYps'), scrapeLeadS: n('scrape.leadS'), scrapeInsideYd: n('scrape.insideYd'), headUp: n('front.headUpYd'), shade: n('front.shadeYd'), gap: n('front.gapYd'), walkedUpDepth: n('front.walkedUpDepthYd'), engageRange: n('front.engageRangeYd'), holdUpLead: n('front.holdUpLeadYd'),
    moveSpeed: n('read.moveSpeedYps'), deepDepth: n('safety.deepDepthYd'), pocketHalfWidth: n('pocket.halfWidthYd'), scrambleSpeed: n('qb.scrambleSpeedYps'), ballArea: n('ball.areaRadiusYd'), eyesConeCos: n('eyes.coneCos'),
    bunchWidth: n('bunch.widthYd'), backfieldDepth: n('backfield.depthYd'), trailOffset: n('trail.offsetYd'), offLeadS: n('trail.offLeadS'), offCushion: n('trail.offCushionYd'), deepZoneHalfWidth: n('deepZone.halfWidthYd'), shoulderOffset: n('shoulder.offsetYd'), containWidth: n('contain.widthYd'),
    rushTrackOffset: n('rush.trackOffsetYd'), spyDepth: n('spy.depthYd'), passSetDepth: n('passSet.depthYd'), passSetPocketDepth: n('passSet.pocketDepthYd'), passSetMirrorGap: n('passSet.mirrorGapYd'), passSetKickStep: n('passSet.kickStepYd'), comboHoldS: n('combo.holdS'), chipHoldS: n('chip.holdS'),
    scanRange: n('scan.rangeYd'), climbMinDepth: n('climb.minDepthYd'), alignLatchS: n('align.latchS'), climbClosingYps: n('climb.closingYps'), comboCommitYd: n('combo.commitYd'), climbBreakdownYd: n('climb.breakdownYd'), comboCommitSpeed: n('combo.commitSpeedYps'), pursueLeadS: n('pursue.leadS'), pursueMaxLeadS: n('pursue.maxLeadS'), pursueAnticipateS: n('pursue.anticipateS'), pursueAttackYd: n('pursue.attackYd'), pursueCutback: n('pursue.cutbackYd'), pursueLineYd: n('pursue.lineYd'), pursueOverTopDropYd: n('pursue.overTopDropYd'), kickClearance: n('kick.clearanceYd'), kickScan: n('pull.kickScanYd'), leadScan: n('pull.leadScanYd'), blockedYd: n('pull.blockedYd'), downReach: n('down.reachYd'), crackDepthYd: n('crack.depthYd'),
    vsPullerShoulder: n('fit.vsPullerShoulder'), pullerLateral: n('fit.pullerLateralYps'), secureEffort: n('secure.effort'), meshApproachEffort: n('mesh.approachEffort'), sidelineRun: n('sideline.runYd'), sidelineRoom: n('route.sidelineRoomYd'),
  };
}
