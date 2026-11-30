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

## Recalibration with the job's standard (SR-6) and the boss's season read (SR-7), 2026-11-29

Two changes in `world/turnover/staff-review.ts`:
- SR-6: each area is placed against its duty family's spread in the competition that season, and the overall
  against the spread of the same job title (5+ holders on 3+ staffs), back on the pooled grade scale. Old run,
  raw overall, floor 64: rung 6 (plan-slice-only seats, mean 59.6, sd 3) took 46% two-strike exits over seasons
  1-2 while rungs 2-5 took 0%. With the standard, every rung sits within a point of the others.
- SR-7: the overall the boss acts on is the mark plus a normal read error, `season_read_sd`. Without it grades
  follow a fixed trait and the first two-strike review purges every low grader once (above).

Fit: `boss-floor-measure.ts --steady=FILE --from=2` replays the rule with read errors over a real run's rows and
counts every review from season 3 on (a second low season under the same boss lets him go). Two targets from
the tally: 4.3% not renewed per review, and let-go after a losing year about twice that after a winning year
(10 of 34 firings after 6 of 36 losing team-years: 10/132 = 7.6% vs 24/660 = 3.6% of about 22 slots a team;
small sample, the 2022 Rams give half). Read error 16: ratio 2.2-2.5; 20: 1.9-2.0; 24: 1.7-1.8. Chosen 20.

Replay checked against play: at floor 55.5 (floor_base 40.5) the replay predicted 2.6% for seasons 3+ and the
real run played 2.1, 2.1, 2.3, 3.1% (seasons 3-6, mean 2.4%; season 2 3.7%, no purge). Refit on that run:

| read sd | floor | share seasons 3+ | after losing | after winning | ratio |
|---|---|---|---|---|---|
| 20 | 58 | 3.6% | 4.9% | 2.5% | 1.95 |
| 20 | 59.5 | ~4.25% | ~5.7% | ~3.0% | ~1.92 |
| 20 | **60.5** | **~4.55% (play ~0.85x: ~3.9-4.1%)** | ~6.1% | ~3.2% | ~1.93 |
| 20 | 61 | 5.0% | 6.8% | 3.4% | 1.99 |

Check run at floor 59.5 (6 seasons; seasons 2-4 digests before the process was killed): not renewed 6.7%, 2.5%,
4.3% (seasons 2, 3, 4). The replay over that run's own rows gave 4.06% at 59.5, so play runs at about 0.85x the
replay (removals take out persistent low graders). Chosen: floor 60.5 at standards 50, `floor_base` 45.5,
`season_read_sd` 20. Final verification run below.

Second count (F-assistant-review-0014, league-wide trackers, 2025 offseason): 2.7-3.5% of slots, a floor
(trackers list 7 of the tally's 14 firings on its own teams). Agrees, does not confirm: the 4.3% stays 1 of 3.
Coordinator slots let go 9.9% a year (0015); in the game boss reviews plus K7.6.1 `coordinator_fired` make that.

Still unmodelled: 6 of 34 real firings came after one season on the staff (the two-season rule forbids it);
`floor_slope` 0.3 and the two-season rule itself have no source.

### Final verification, floor 60.5 (`floor_base` 45.5), `season_read_sd` 20 (real turnover digest, same seed)
| season reviewed | kept | role reduced | not renewed | share not renewed |
|---|---|---|---|---|
| 1 | 853 | 317 | 0 | 0% |
| 2 | 847 | 195 | 93 | 8.2% |
| 3 | 869 | 235 | 31 | 2.7% |
| 4 | 820 | 236 | 57 | 5.1% |
| 5 | 846 | 230 | 41 | 3.7% |
| 6 | 840 | 209 | 54 | 4.9% |

Seasons 3-6: 183 of 4468 reviews = **4.1%** (target 4.3%). Season 2 still runs high (8.2%): the first two-strike
review meets the whole founding staff, including its persistent low graders. Coordinators: boss reviews about 4%
plus K7.6.1 `coordinator_fired` 2-6 a season over 96 coordinator slots (about 3.6%) = about 7.7%, under the 9.9%
of F-assistant-review-0015. `role_reduced` runs about 20% a season and has no effect yet (owed from PR 448).

## Season-2 spike and coordinators (2026-11-29, later thread)

Cause of the season-2 8.2%: measured on the final run's rows (`_zscan`-style read: each person's mark and boss in
consecutive seasons). Founding pairs 2026->2027 shared a boss 1095 of 1110 times (93%); later pairs 745/963 and
856/1010 (65-75%, staff moves and firings change the seat above). Replaying the rule with read error 20 over the
true marks: expected two-strike share 7.2% for the founding pair, 4.2-4.8% later. Grade persistence was not the
driver: the reviewed holders' mean hidden evaluation z stays at 0.00-0.04 every season (mark ~ 74.5 + 5.2 z,
r 0.62), and year-to-year mark correlation is 0.40-0.60 in every pair.

SR-9 (founding history): at the world's first review an assistant has a past season under the same boss with
chance `coach.foundingSameBossShare` 0.75 (the tally's 197 of 790 slots emptied a year), read as a holder drawn from
the job's pooled spread plus the read error. TO-32/SR-8: OC/DC answer to their unit (coordinator-units.md).

Run with SR-8, SR-9, TO-32, floor 60.5 (same seed, 6 seasons): not renewed 5.6%, 4.9%, 2.9%, 4.1%, 3.1%, 2.7%
(seasons 3-6 3.2%; OC/DC no longer counted here). Pro unit firings add about 0.3 x 1/3 of 64 OC/DC slots, about
6 a season, 0.5 percent of the ~1,100 reviewed slots. Refit: floor 61 (`floor_base` 46) for about 3.8% from boss
reviews, 4.3% with the unit review.

### Verification, floor 61 (`floor_base` 46), SR-8, SR-9, TO-32 (same seed, 6 seasons, real turnover digest)
| season reviewed | kept | role reduced | not renewed | share | pro OC/DC unit firings (64 slots) |
|---|---|---|---|---|---|
| 1 | 844 | 259 | 67 | 5.7% | - |
| 2 | 823 | 242 | 57 | 5.1% | 5 |
| 3 | 869 | 217 | 42 | 3.7% | 4 |
| 4 | 817 | 243 | 44 | 4.0% | 8 |
| 5 | 852 | 221 | 40 | 3.6% | 8 |
| 6 | 823 | 239 | 31 | 2.8% | 4 |

Seasons 3-6: boss reviews 157 of 4438 (3.5%) plus 24 pro unit firings = 4.1%; seasons 2-6 4.4% (target 4.3%).
Season 2 now 5.1% (was 8.2%); seasons 1-2 still run about 1.4x later seasons (founding draw independent of the
season's mark, a one-off). Pro OC/DC unit firings 29 of 320 slot-seasons = 9.1% (data rule predicts ~10%; world
games here are the tool's fixed-points test double). Real OC/DC 11.7% (11 of 94), so boss reviews of special
teams coordinators and unit firings together sit a little under the real coordinator rate.

## Refit to 7.3% (2026-11-29, special teams rule TO-33 in)
Target moved to F-assistant-review-0020 (all retained-coach NFL staffs 2022-2025, 7.3%; the 12-team 4.3% is a low
estimate, see other-teams-2025/README.md). With TO-33 (special teams coordinators off the floor, let go 0.132 after
a losing season, 0.056 otherwise):
- floor 61 run: not renewed seasons 3-6 3.6, 4.3, 2.9, 2.6%; pro coordinators let go 5-11 a season (about 8.5% of
  96 coordinator chairs, special teams about 8%, real 8.2%); total 4.1%.
- Steady replay (sd 20): floor 66 6.98%, risk ratio after losing 1.86. Real runs sit about 0.8x the replay.
- floor 68 (floor_base 53) run: total (not renewed + pro coordinators) by season 10.2, 9.3, 7.5, 8.5, 6.9, 6.4%;
  seasons 3-6 7.3% (target 7.3%). Season 1 still about 1.4x (founding draw, SR-9).
