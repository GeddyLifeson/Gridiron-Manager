// Tuning constants of the tick resolver assembly (WP-23). Every row is a starting value chosen by the
// module's author (basis 'assumption') unless the leaf states it. None is a rule value: rules arrive by
// key. The stand-in rows exist only while WP-20, WP-21 or WP-22 is missing and go when they land.
import type { ParamFile, ParamTable } from '@gm/schema';
import { defineParams, fastParams, type ParamRow } from '../tick/param-util.ts';

const A = 'assumption' as const;
const ROWS: readonly ParamRow[] = [
  // Where the two units stand when the pre-snap phase starts (J5.1): a huddle each side of the ball.
  ['setup.huddleDepthYd', 8, 3, 15, 'yd', A, 'J5.1.1', 'film: units reach their alignment before the snap'],
  ['setup.huddleSpacingYd', 0.8, 0.5, 2, 'yd', A, 'J5.1.1', 'none'],
  // Perception keeps 1.5 s of history (J3.1.1); it starts this many ticks before the snap.
  ['setup.perceptionLeadTicks', 20, 15, 100, 'ticks', A, 'J3.1.1', 'must cover the longest key delay'],
  ['setup.defaultCohesion', 0.5, 0, 1, 'ratio', A, 'J3.6.1', 'D9.5.1 cohesion when the call names no dependents'],
  // J3.2.2 what a key shows (key-evidence.ts). Evidence per tick, + toward run and - toward pass. The five sizes
  // the bible names are its starting values; the handoff, the ball in the air and the distances are the author's.
  ['keyRead.lineRunEvidence', 1.0, 0.3, 2, 'evidence', 'bible', 'J3.2.2', 'J3.2.2 time to read run'],
  ['keyRead.linePassEvidence', -1.0, -2, -0.3, 'evidence', 'bible', 'J3.2.2', 'J3.2.2 time to read pass'],
  ['keyRead.pullEvidence', 1.5, 0.5, 3, 'evidence', 'bible', 'J3.2.2', 'J3.3.2 counter test'],
  ['keyRead.backPathEvidence', 0.8, 0.2, 2, 'evidence', 'bible', 'J3.2.2', 'J3.3.1 linebacker depth against play action'],
  ['keyRead.qbDropEvidence', -0.8, -2, -0.2, 'evidence', 'bible', 'J3.2.2', 'J3.2.2 time to read pass'],
  ['keyRead.handoffEvidence', 1.5, 0.5, 3, 'evidence', A, 'J3.2.2', 'a ball seen in a runner\'s hands settles the read'],
  ['keyRead.pitchLeadS', 0.3, 0, 1, 's', A, 'J3.2.2', 'a pitch is read by the back it is heading to: where the ball will be this far ahead'],
  ['keyRead.ballInAirEvidence', -2, -4, -0.5, 'evidence', A, 'J3.2.2', 'a thrown ball settles the read'],
  ['keyRead.releaseEvidence', -0.8, -2, -0.2, 'evidence', A, 'J3.2.2', 'a receiver running his stem shows pass to the man keyed on him'],
  ['keyRead.releaseStemYd', 3, 1, 6, 'yd', A, 'J3.2.2', 'a receiver this far downfield has released into a route'],
  ['keyRead.qbDropStepYd', 1.0, 0.3, 3, 'yd', A, 'J3.2.2', 'a quarterback this far back off his spot with no back downhill is dropping'],
  ['keyRead.lineStepYd', 0.3, 0.1, 1, 'yd', A, 'J3.2.2', 'a lineman this far off his spot, forward or back, shows his hat'],
  ['keyRead.pullStepYd', 1.5, 0.5, 3, 'yd', A, 'J3.2.2', 'a lineman this far down the line is pulling'],
  ['keyRead.backStepYd', 1.0, 0.3, 3, 'yd', A, 'J3.2.2', 'a back this far downhill before the mesh shows a run path'],
  ['keyRead.backfieldDepthYd', 2, 1, 5, 'yd', A, 'J3.2.2', 'an eligible man at least this deep at the snap is a back'],
  // Part 33: 1.0 -> 1.26, the real mean handoff time after the snap (NFL public 2017 tracking game KC at NE, 44 back runs:
  // 1.26 s; gun 1.04, under centre 1.34-1.40; 1 of 3). At 1.0 s defenders read pass before a play-action fake had reached
  // the mesh, and play action gained less than a dropback (real 7.29 v 5.79 yd a dropback, nflverse 2022-24).
  ['keyRead.meshS', 1.26, 0.5, 2, 's', A, 'J3.2.2', 'a quarterback who still has the ball this long after the snap is dropping'],
  // J6 engagements as bodies (Interact stage).
  ['interact.contactGapYd', 0.25, 0, 1, 'yd', A, 'J6.1.2', 'a block starts when the body circles are this close'],
  ['interact.coverContactGapYd', 0.75, 0, 1.5, 'yd', A, 'J6.1.2', 'on a kickoff, a block on a man covering the kick starts when the body circles are this close (arm\'s reach from the set-up zone)'],
  ['runLev.zPerSide', 0.5, 0, 1.5, 'z', A, 'J6.3.1', 'run block leverage at contact (who has the play-side shoulder): a blocker fully between his man and the runner\'s track gets this much z, one fully on the far side loses it (a down block has angle, a reach on a wide shade is hard)'],
  // Part 33: retuned after the wide-zone back's press aim moved from the guard's leg to the drawn hole at the tight end's
  // outside leg (the content's aim). 128 pro games: wide zone 2.3 -> ~4.4 ypc (PFF 2016 3.84, PFF 2020-22 3.78, Fantasy
  // Points 2021-24 4.26; conflict, 1 of 3 each), inside zone ~4.3 (PFF 2020-22 3.90, PFF 2016 4.09; 2 of 3).
  // Part 45: halved (-1.8 -> -0.9, -0.9 -> -0.45). Both were tuned against a back who reached the line ~0.7 s early and a
  // blocked defender who could run his blocker into the backfield (contest runBlock.gLosing). With the back slowed and
  // that fixed, the old values made wide zone 2.0 ypc with 48% stuffed. 96 pro games: wide zone 4.45, inside zone 4.35.
  ['runZone.wideZ', -0.9, -3, 1, 'z', A, 'J6.3.1', 'z added to a wide-zone blocker\'s run block (negative: the defender wins more, ends set the edge and tackles penetrate); zone only'],
  ['runZone.insideZ', -0.55, -3, 1, 'z', A, 'J6.3.1', 'z added to an inside- or split-zone blocker\'s run block; zone only'],
  // Part 49 (2026-12-01): duo blocks had no handicap and duo ran 5.1-5.5 ypc with 11% stuffed (inside zone 17%). duoZ -0.7 and insideZ -0.45 -> -0.55,
  // 384 pro games: duo 3.84, inside zone 4.08 (PFF 2020-22 duo 3.71, 1 of 3; inside zone 3.90-4.09, 2 of 3), all-run stuff 21 -> 22%.
  ['runZone.duoZ', -0.7, -3, 1, 'z', A, 'J6.3.1', 'z added to a duo blocker\'s run block (same line scaling as the zone z); duo only'],
  ['runZone.lineScale', 0.4, 0, 1, 'share', A, 'J6.3.1', 'share of the zone z kept when the defender is still at the line (depth under runZone.lineYd); 1 = same as off the line'],
  ['runZone.lineYd', 1.6, 0, 5, 'yd', A, 'J6.3.1', 'depth past the line of scrimmage under which a blocked defender counts as a line defender for runZone.lineScale'],
  ['runLev.leadS', 0.5, 0, 1.5, 's', A, 'J6.3.1', 'the runner\'s track is where he will be this far ahead'],
  ['combo.commitYd', 3, 1, 5, 'yd', A, 'J6.3.2', 'a linebacker this close to the helper on a double has committed to the blockers\' side: the helper climbs'],
  ['combo.commitSpeedYps', 1, 0, 4, 'yd/s', A, 'J6.3.2', 'a linebacker coming downhill at least this fast has committed'],
  ['combo.climbMinS', 1, 0, 1.5, 's', A, 'J6.3.2', 'duo only: the helper on a double stays on the down lineman at least this long before a committed linebacker lets him climb (part 25: duo 3.0 -> 3.64 ypc; PFF 2020-22 duo 3.71, inside zone 3.90, power 4.53, 1 of 3)'],
  ['combo.onLineYd', 1.5, 0.5, 3, 'yd', A, 'J6.3.2', 'a defender deeper than this off the ball is a second-level defender (J4.1.2 front.onLineDepthYd)'],
  ['interact.breakGapYd', 1.5, 0.5, 3, 'yd', A, 'J6.1.2', 'a block ends when the bodies are this far apart'],
  ['interact.wonRecoveryS', 1.5, 0.5, 4, 's', A, 'J6.1.2', 'defender out of the play after A = +1 on a run block (pancake or driven off); part 10 1.5 -> 0.5 with runBlock.sigma 0.70; part 46 back to 1.5: at 0.5 a lineman the blocker had beaten was free again by ~2.1 s, as the back reached the line, and made 1 in 3 of the tackles behind it (first contact 42% behind the line v 19% in 2017 tracking, 1 of 3; PFF 2017 yards before contact ~1.7 v sim 1.0). DL tackle share 42 -> 39% (35, 1 of 3). Assumption'],
  ['interact.passWonRecoveryS', 0.5, 0.1, 4, 's', A, 'J6.1.2', 'rusher stalled after a pass blocker wins the rep (A = +1): a lockout, rarely a pancake, so he is back on his feet sooner than a run-blocked man'],
  ['interact.puntWhiffRate', 0.015, 0, 0.5, 'share', A, 'J9.4.3', 'chance a punt-shield protector misses a rusher the first time he meets him before the kick; fitted to punt blocks by rush count (PFF puntRushers, NFL Big Data Bowl 2022)'],
  ['interact.puntWhiffPastRate', 0.7, 0, 1, 'share', A, 'J9.4.3', 'chance a punt-shield protector misses a rusher who has already slipped past another protector (a man in space at full speed); fitted to punt blocks against 1-2 rushers (PFF puntRushers, NFL Big Data Bowl 2022)'],
  ['interact.shedFreeS', 0.6, 0.1, 2, 's', A, 'J6.1.2', 'no blocker can pick him up again this soon after a shed'],
  ['interact.coverHoldS', 1.5, 0.2, 3, 's', A, 'J6.1.2', 'a block on a man covering a kick holds him up this long at an even contest (a hold-up, not a sustained block)'],
  ['interact.pastYd', 0.5, 0, 3, 'yd', A, 'J6.1.2', 'the carrier is past a run-blocked defender once he is this far downfield of him'],
  ['interact.awayBoxYd', 5, 0, 20, 'yd', A, 'F8.6.2', 'pursuit over the top: the carrier is outside the box once he is this far across the field from the ball spot (lang box.halfWidthYd, J4.1.2)'],
  ['interact.awayYd', 3, 0, 20, 'yd', A, 'F8.6.2', 'pursuit over the top: a run-blocked defender the carrier is this far across the field from, running away from him, comes off the block after interact.pastHoldS. Assumption'],
  ['interact.awayYps', 2, 0, 10, 'yd_per_s', A, 'F8.6.2', 'pursuit over the top: the carrier is running away from the defender across the field at least this fast. Assumption'],
  ['interact.pastHoldS', 0.25, 0, 3, 's', A, 'J6.1.2', 'a run block on a defender the carrier has run past holds him this long at an even contest (longer when the blocker is winning) before he turns to chase. Part 54: DL first tacklers on 6-9 yd runs 1.7 -> 10.5% (nflverse 2022-24 inside runs 18.9%, 1 of 3), 3-5 yd 18 -> 26% (real 39.7%); at 0 s and 0 yd ypc fell to 2.1. Assumption'],
  ['interact.helpClearYd', 2.5, 1, 5, 'yd', A, 'J6.2.1', 'a pass protector with a free rusher of his own this near does not join a double team'],
  ['interact.interiorHalfWidthYd', 2.5, 1, 5, 'yd', A, 'J6.2.1', 'rushers inside this lateral distance use the interior row'],
  ['interact.comingDepthYd', 6, 3, 10, 'yd', A, 'F5.5.1', 'a defender this near the line and closing on it is read as a rusher by the protection'],
  ['interact.onLineDepthYd', 1.5, 0.5, 2.5, 'yd', A, 'F5.2.2', 'a defender this near the line is a rusher to the protection until he backs off it'],
  ['interact.comingYps', 1, 0.3, 3, 'yd/s', A, 'F5.5.1', 'closing speed toward the line that reads as a rush'],
  ['interact.zoneSlackYd', 0.3, 0, 1, 'yd', A, 'F5.4.1', 'a slide blocker takes a rusher this far outside his gap'],
  ['interact.exchangeYd', 1, 0.5, 3, 'yd', A, 'F5.8', 'a rusher this far across the field from the protector who has him, nearer a free protector, is passed to that protector (design value: about a gap)'],
  // Part 39 (F4 gap schemes): on a play with a puller the line blocks down and back, away from the hole; a down blocker
  // takes by contact no man this far or more to the hole side of him (that man is the kick-out's). Before this the
  // play-side tackle on power and counter was locked on the 5-technique end by touch at the snap tick (90% of plays),
  // though his down block aimed inside, and the kick-out had no end to kick. Applied to every run blocker by step side
  // it broke zone blocking (all runs 4.45 -> 3.09 ypc), so it is held to plays with a puller.
  ['interact.downBlockHoleSideYd', 0.175, 0, 1, 'yd', A, 'J5.2.2', 'on a play with a puller a run blocker takes by contact no man more than this far to the hole side of him (the head-up width)'],
  ['interact.freePressureYd', 2, 1, 3, 'yd', A, 'J6.2.4', 'a rusher no blocker touched who gets this near the passer is an unblocked pressure (the J6.2.5 pressure distance)'],
  // J2.1.3 planted cuts on drawn paths (route-cuts.ts).
  ['route.cutMatchYd', 4, 0.5, 8, 'yd', A, 'J2.1.3', 'a break point moved by a K1 depth or width error is still his break when his aim is this close to the drawn one'],
  // J7.3.1 inputs: whom the quarterback watches while he is on a read (plugs.ts). The count is spent
  // from his J3.1.2 attention capacity (3 at grade 50), after the receiver himself.
  // Tuned from 2 and 12 (Assumption): a deep throw comes down 15 to 25 yd past where the receiver is at the release, and
  // with two defenders watched over the next 12 yd he never saw the safety he threw it to.
  ['qb.watchDefenders', 3, 0, 4, 'count', A, 'J7.3.1', 'J15.4.1 interception rate by depth'],
  ['qb.watchAheadYd', 22, 4, 25, 'yd', A, 'J7.3.1', 'J15.4.1 interception rate by depth'],
  // The catch point as bodies (J6.5.1). The chances themselves are the contest file's rows.
  ['catch.reachPerHeight', 1.3, 1.1, 1.5, 'ratio', A, 'J6.5.1', 'standing reach as a share of height; a ball above it cannot be played'],
  ['catch.leapPerZYd', 0.1, 0, 0.3, 'yd/z', A, 'J6.5.1', 'reach height gained per z of explosiveness'],
  ['catch.boundaryRoomYd', 1.5, 0.5, 4, 'yd', A, 'J6.5.1', 'closer to a sideline or end line than this, the feet-in-bounds draw is taken'],
  ['catch.hitGapYd', 0.2, 0, 1, 'yd', A, 'J6.5.1', 'a defender this close to the receiver, and closing, hits him as the ball arrives'],
  ['catch.hitClosingYps', 3, 0.5, 8, 'yd/s', A, 'J6.5.1', 'closing speed that makes the contact a hit'],
  ['catch.movingYps', 2, 0.5, 5, 'yd/s', A, 'J6.5.1', 'receiver faster than this has a direction a defender can trail'],
  ['catch.knockDownKeep', 0.25, 0, 1, 'ratio', A, 'J6.5.1', 'share of its pace a dropped or broken-up ball keeps'],
  // Ruling 2026-11-26 (one pro scale, no level of play): the hands at a ball are read against the men across from it.
  ['catch.opposedShare', 1, 0, 1, 'ratio', A, 'J6.5.1', 'equal rosters at 25, 40, 50 and 75: drop and interception rates do not move with the level'],
  // Margins pass 27: the part of that reference taken from the catcher's own eleven instead of the men across (0: them alone).
  // Any value keeps equal rosters on the same game at every level, like qb oppose.fieldShare.
  ['catch.fieldShare', 0, 0, 1, 'ratio', A, 'J6.5.1', 'equal rosters at 25, 40, 50 and 75: drop and interception rates do not move with the level'],
  // Kick-play operation (J9.4 to J9.6): values the call content will carry once it has them.
  ['kick.aimLatYd', 12, 0, 25, 'yd', A, 'J9.5.1', 'lateral aim of a directional punt or kickoff'],
  ['kick.kickoffTargetAlongYd', 62, 30, 80, 'yd', A, 'J9.6.1', 'called landing point until the kick call carries one'],
  ['kick.pressureRangeYd', 5, 1, 10, 'yd', A, 'J9.5.1', 'free rusher inside this range is full pressure on the punter'],
  // A play from a kicking look (F12.7.1): the long snap flies at the speed the punt operation gives it,
  // `this depth / (ball.block.puntSnapS - ball.block.puntPerZS * z_longSnap)`, to whoever takes it.
  ['kickLook.puntSnapDepthYd', 14.5, 13, 16, 'yd', 'bible', 'J9.4.3', 'J9.4.3: a long snap of 0.75 s to a punter at 14 to 15 yd'],
  // I4.6.1 the trigger read of a fake: the designated player reads the look right with this chance at grade 50
  // (the bible's starting values, status Assumption), moved on the logit scale by his play_recognition z.
  ['kickLook.check.reppedChance', 0.85, 0.5, 0.99, 'ratio', A, 'I4.6.1', 'I4.6.1 starting value: a fake repped in practice this week'],
  ['kickLook.check.installedChance', 0.6, 0.3, 0.95, 'ratio', A, 'I4.6.1', 'I4.6.1 starting value: a fake installed but not repped'],
  ['kickLook.check.perZ', 0.4, 0, 1.5, 'logit/z', A, 'I4.6.1', 'design value: a reader 2 z sharp reads a repped look about 93% of the time'],
  // Stand-ins. Not football: they only let a play end while the real modules are missing.
  ['standIn.qbHoldS', 6, 2, 20, 's', A, 'J7', 'stand-in only'],
  ['standIn.touchGapYd', 0.1, 0, 1, 'yd', A, 'J8', 'stand-in only'],
  ['standIn.reachHeightYd', 2.5, 1, 3.5, 'yd', A, 'J6.7.2', 'stand-in only'],
];

export const PARAMS: ParamFile = defineParams('tickResolver', '0.1.0', ROWS);

export type TickResolverParams = Readonly<Record<string, number>>;

let cachedTable: ParamTable | null = null, cached: TickResolverParams | null = null;
/** The module's rows as a plain record keyed without the module prefix. Read once per parameter table. */
export function tickResolverParams(t: ParamTable): TickResolverParams {
  if (cachedTable === t && cached !== null) return cached;
  const out: Record<string, number> = {};
  for (const p of PARAMS.params) { const short = p.name.slice('tickResolver.'.length); out[short] = t.num(p.name); }
  const fast = fastParams(out);
  cachedTable = t; cached = fast;
  return fast;
}
