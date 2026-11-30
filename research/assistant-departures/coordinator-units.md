# Coordinator firings against unit results (2026-11-29)

Question: when do head coaches who stay let their offensive or defensive coordinator go? The game's old K7.6.1
rule (unit 3 points per game under the competition mean two seasons running, `coach.unitBelowPoints`, no source)
is checked against the real firings, and a rule is read from them.

## Data
- Fired list: the strict tracker count of F-assistant-review-0015 (fired on both the Fox Sports and NFL.com
  trackers; `/mnt/project-files/research/assistant-departures-second-count-2026-11-29.md`). Offensive and
  defensive coordinators only (special teams have no unit score): after 2024 Lake ATL D, Anarumo CIN D,
  Slowik HOU O, Sorensen SF D, Grubb SEA O; after 2025 Roman LAC O, Patullo PHI O, Grizzard TB O, Morton DET O,
  Whitt WAS D, Eberflus DAL D. 11 firings.
- Slots: teams whose head coach stayed, 25 after 2024 and 22 after 2025 (the same lists as 0015), 2 units each = 94.
- Unit results: regular-season points scored and allowed per game from every game score in nflverse
  `games.csv` (https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv, read 2026-11-29,
  sha256 prefix 5c0ebfa7d4b3ba85), against that season's league mean. Script: `coordinator_units.py`.
- Score cross-checks (second sources, read 2026-11-29): Lions 2024 564 points, nflverse 564, SI ("set
  organizational records for ... points (564)") and StatMuse ("scored the most points by a team in 2024, with
  564 points") agree. StatsCrew player-scoring totals: Cowboys 2025 469 (nflverse 471), 49ers 2024 383 (nflverse
  389); player scoring leaves out team points such as safeties, so these agree within that gap but are not exact.

## Per firing (points per game against the league mean, positive is better; rank of 32)
| Season | Team | Unit | This season | Last season | Rank |
|---|---|---|---|---|---|
| 2024 | ATL | D | -2.0 | -0.2 | 23 |
| 2024 | CIN | D | -2.6 | -0.8 | 25 |
| 2024 | HOU | O | -1.0 | +0.4 | 19 |
| 2024 | SF | D | -2.7 | +4.2 | 29 |
| 2024 | SEA | O | -0.9 | -0.4 | 18 |
| 2025 | LAC | O | -1.4 | +0.7 | 20 |
| 2025 | PHI | O | -0.7 | +4.3 | 19 |
| 2025 | TB | O | -0.7 | +6.6 | 18 |
| 2025 | DET | O | +5.3 | +10.3 | 4 |
| 2025 | WAS | D | -3.5 | -0.1 | 27 |
| 2025 | DAL | D | -7.0 | -4.6 | 32 |

- Worse than last season: 11 of 11. Below the league mean: 10 of 11. Old game rule (3 under, two seasons): 1 of 11 (DAL).
- Six of the 11 were in their first season on the job, so no two-season rule can produce them.

## Rates (94 slots)
| Unit condition this season | Units | Of them fired | Chance |
|---|---|---|---|
| below the mean | 40 | 10 | 25% |
| worse than last season | 45 | 11 | 24% |
| **below the mean and worse** | **33** | **10** | **30%** |
| below or worse | 52 | 11 | 21% |

Sensitivity, firings on either tracker or "parted ways" added (Dorsey CLE 2024 -7.7 from +1.5, Lombardi DEN 2025
+0.6 from +2.1, Kingsbury WAS 2025 -2.1 from +5.6, Engstrand NYJ 2025 -5.4 from -3.0): all 15 worse than the
season before, 13 of 33 "below and worse" units = 39%.

Long run, 2000-2025 (1,652 unit-seasons): 34.6% of units finish below the mean and worse than the year before.
So the rule gives about 0.30 x 0.35 = 10.5% of OC/DC slots a year, against 11 of 94 = 11.7% real (strict).

## Chosen
TO-32: a unit below the competition's mean and worse than its last season puts its coordinator out with chance
`coach.unitLetGoChance` 0.3 (10 of 33). SR-8: offensive and defensive coordinators are no longer let go by the
staff-work floor (their boss-graded families sit at the neutral mark, SR-1), only role-reduced; special teams
coordinators stay under the floor.

## Cautions
- Two offseasons, 11 firings, 33 exposed units: small. The register computes 2 of 3 (tracker fired list plus nflverse scores); one more season or an independent fired list would make it Verified.
- Points per game is a crude unit score (offense includes return and defensive scores, defense includes
  points given up by the offense). The trackers do not give reasons, so "worse than last year" is a fit, not a stated cause.
