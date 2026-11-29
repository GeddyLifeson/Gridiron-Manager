# Boss standards floor calibration (2026-11-29)

Target: F-assistant-review-0012 (1 of 3, own tally in this folder): 34 of 790 NFL assistant slots let go per
offseason under head coaches who stayed = 4.3 percent (upper bound 6.1 percent).

Method: `npx tsx packages/app-services/test/play/tools/boss-floor-measure.ts --seasons=6 --out=FILE` plays a small
world's career year (seed 00000000c0ffee30, seat games through the reference resolver, other games a test double)
and writes every assistant's season areas exactly as `world/turnover/staff-review.ts` reads them (season delta of
the `career.staffWork` record, boss = holder of the seat above, losing season). Cross-check: season 1 wrote 1178
rows and the turnover digest reviewed 1178 (`staff_review_kept`). `--sweep=FILE` replays the S4.5.1 rule over the
rows for each floor (blame drift for a losing season, trust 20, two seasons under the same boss).

## Grades (season 1, 1178 reviews)
Overall quantiles: p01 55.8, p05 59.1, p10 63.3, p25 74.2, p50 78.3, p75 82.4, p90 86.6.
Old floor (floor_base 30 + 0.3 x standards 50 = 45) sat below every review: nobody was ever let go.

## Not-renewed share per review, seasons 2+ (first season cannot have two strikes)
| floor | not renewed | reviews | share |
|---|---|---|---|
| 60 | 104 | 3367 | 3.1% |
| 62 | 124 | 3328 | 3.7% |
| 63 | 137 | 3313 | 4.1% |
| **64** | **143** | **3297** | **4.3%** |
| 65 | 152 | 3286 | 4.6% |
| 66 | 162 | 3278 | 4.9% |

Chosen: floor 64 at standards 50, so `floor_base` 49 (`floor_slope` 0.3 kept; unsourced).

## Flags
- Skew by role (floor 64, seasons 1-3): position and other seats 4.4%, coordinators 0.4%, film taggers 0%. The
  families graded only by the boss (plan slice, coordinator public, staff management) sit near the boss's neutral
  mark 60 (SR-1 middle facets, no beliefs), so coordinators score about 60 every season and the floor barely
  separates them, while truth-graded families (tagging ~85, drawings ~89) are rarely low. The tally has no
  per-role split to compare against. Coordinators are also let go by K7.6.1 unit reviews (`coordinator_fired`),
  which the 4.3% includes; this calibration counts only boss reviews, so the career total is a little above 4.3%.
- One seed, one small world, three to six seasons. The two-season rule is untested by data (no sample team had two
  losing seasons in a row) and 6 of the 34 tally firings came after one season in the window.
- Target is 1 of 3: a second, independent count (team sites, local papers, college) is owed.

## Verification run with floor_base 49 (real turnover digest, same seed, 4 seasons) — CALIBRATION DOES NOT HOLD
| season reviewed | kept | role reduced | not renewed | share not renewed |
|---|---|---|---|---|
| 1 | 1041 | 129 | 0 | 0% (no second strike possible) |
| 2 | 1014 | 12 | 109 | 9.6% |
| 3 | 1028 | 18 | 6 | 0.6% |
| 4 | 1019 | 15 | 10 | 1.0% |

The offline sweep averaged a one-time purge. In play, almost everyone low in season 1 is low again in season 2
(grades follow a fixed accuracy trait), is let go, and is replaced by someone graded higher; after that the rate
falls to about 1%, far under 4.3%. Real firings are much less predictable (24 of 34 in the tally came after a
winning year, 6 after one season on the box). Next: the decision needs season-to-season change that the grades
lack (or a chance-based decision around the floor), then recalibrate on seasons 3+ only. floor_base 49 stays as
an interim value (better than the old floor that let nobody go) and is NOT calibrated.
