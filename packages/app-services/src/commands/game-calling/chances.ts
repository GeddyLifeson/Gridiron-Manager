// Last-down chances for the staff adviser (I5.1.2, N2.4.1 inputs; head-coach-nuance game wiring job A): the chance
// of converting by distance, the field goal make curve, where a punt or a missed kick leaves the opponent, and the
// try. The adviser reads them as the truth of this game (centre of the analyst's error, the decision record's truth
// view) and as the decision book's generic cell.
//
// STAND-IN: these are league rates, not the engine's own chances for this matchup. The bible's truth is "the true
// engine values" (I5.1.2); the engine has no closed form for them, so a measured engine table by distance and kicker
// (the calibration harness, J15) replaces `leagueChances` later. Until then the truth view has no matchup in it and
// equals the book on the same state.
//
// Sources (facts/measured-rate.json, 1 of 3 each: one nflverse collection, 2022 to 2024; college cfbfastR 2022 to 2025):
// F-measured-rate-0490 to 0496 fourth downs converted by yards to go; F-measured-rate-0052 pooled 0.532 (2 of 3);
// F-measured-rate-0147 to 0152 field goal percentage by kick distance; F-measured-rate-0162 extra points 0.951;
// F-measured-rate-0164 two-point tries 0.475; F-measured-rate-0169 gross punt 47.3 yd; F-measured-rate-0332 college
// fourth downs converted 0.5382; F-measured-rate-0335 college field goals made 0.7619; F-measured-rate-0153,0156,0159
// pro field goals made 0.85, 0.859, 0.84 by season. Everything else below is marked Assumption.
import type { strength } from '@gm/models';
import type { RuleSet } from '@gm/schema';

/** Field goal make share by kick distance band, pro (F-measured-rate-0147 to 0152). Upper bound of each band, yards. */
const PRO_FG_BANDS: readonly (readonly [number, number])[] = [[29, 0.977], [39, 0.936], [44, 0.835], [49, 0.743], [54, 0.742], [Infinity, 0.593]];
/** Pro field goals made over all distances, 2022 to 2024 (mean of F-measured-rate-0153, 0156, 0159). */
const PRO_FG_ALL = (0.85 + 0.859 + 0.84) / 3;
/** College field goals made, all distances (F-measured-rate-0335). The college curve is the pro curve scaled to it (Assumption). */
const COLLEGE_FG_ALL = 0.7619;
/** Snap to kick: the line of scrimmage plus the end zone and the hold, J9.4.1 (world chart `chart.fourth.kickDistanceAddYd`). */
const KICK_ADD_YD = 17;
/** Assumption: no try past this kick distance is made in the stand-in (the longest pro make is 66 yd; tries past 64 are rare). */
const FG_MAX_KICK_YD = 64;

/**
 * Fourth-down conversion by yards to go, pro 2022 to 2024 (F-measured-rate-0490 to 0496, 1 of 3 each; the pooled
 * share over these counts is the 0.532 of F-measured-rate-0052). Upper bound of each band in whole yards (inches
 * count as 1, the public convention). Same-distance third downs (F-measured-rate-0497 to 0503) agree within sampling
 * error. College uses the pro curve (Assumption: no college by-distance rows; college pooled 0.5382, 0332).
 */
const CONVERT_BANDS: readonly (readonly [number, number])[] = [[1, 0.6847], [2, 0.5591], [3, 0.5311], [5, 0.4864], [7, 0.381], [10, 0.2841], [Infinity, 0.1469]];

/** Gross punt (F-measured-rate-0169). Assumption: 6 yd of return on average, so a net of 41.3 yd. */
const PUNT_GROSS_YD = 47.3;
const PUNT_RETURN_YD = 6;
/** Assumption: a punt that would come down inside the 12 is aimed to die there instead (no touchback, no return). */
const PUNT_POOCH_YD = 12;
/** Assumption: the staff does not consider a punt that would net under 15 yards. */
const PUNT_MIN_NET_YD = 15;

/** Pro try chances (F-measured-rate-0162, 0164). College uses the same (Assumption: no college try rows yet). */
const KICK_TRY = 0.951;
const TWO_POINT = 0.475;

function proFieldGoal(kickYd: number): number {
  if (kickYd > FG_MAX_KICK_YD) return 0;
  for (const [upTo, share] of PRO_FG_BANDS) if (kickYd <= upTo) return share;
  return 0;
}

export function convertChance(distanceYd: number): number {
  const whole = Math.max(1, Math.ceil(distanceYd - 1e-9));
  for (const [upTo, share] of CONVERT_BANDS) if (whole <= upTo) return share;
  return CONVERT_BANDS[CONVERT_BANDS.length - 1]![1];
}

/** League last-down chances for a rule set (see the header: a stand-in for the engine's own chances). */
export function leagueChances(rules: RuleSet): strength.ChartEstimates {
  const college = rules.level === 'college';
  const fgScale = college ? COLLEGE_FG_ALL / PRO_FG_ALL : 1;
  const field = rules.num('field.goal_to_goal_yd');
  // `fg.miss_spot`: the pro kick spot (7 yd behind the line, J9.4.1 snap depth plus hold) or the college previous spot.
  const previousSpot = rules.opt('fg.miss_spot').startsWith('previous');
  return {
    convert: (d) => convertChance(d),
    fieldGoal: (ytg) => Math.min(0.99, proFieldGoal(ytg + KICK_ADD_YD) * fgScale),
    missedFieldGoalSpot: (ytg) => field - (previousSpot ? ytg : ytg + 7),
    punt: (ytg) => {
      // Where it comes down, yards from the opponent's goal; a short field is pooched to die at the 12 with no return.
      const landing = ytg - PUNT_GROSS_YD;
      const end = landing > PUNT_POOCH_YD ? landing + PUNT_RETURN_YD : PUNT_POOCH_YD;
      return ytg - end < PUNT_MIN_NET_YD ? null : field - end;
    },
    kickTry: KICK_TRY,
    twoPoint: TWO_POINT,
  };
}
