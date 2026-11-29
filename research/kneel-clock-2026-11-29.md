# Kneel-down clock: measured values (2026-11-29)

Purpose: replace the two assumption parameters in `packages/app-services/src/teaching/params.ts`, `teaching.kneelPlaySeconds` (2) and `teaching.snapMarginSeconds` (1), with measured values. `kneelOut` drops the game clock per kneel by kneelPlaySeconds + (40 - snapMarginSeconds).

Fact rows: `facts/kneel-clock.json` (F-kneel-0001 to 0004). Script: `research/kneel_clock.py`. Scratch data lived in /tmp/claude-0/kneel/ (not kept).

## 1. Method

All clocks are whole seconds left in the quarter as printed at the snap. Kneel plays are `qb_kneel` (nflverse) or text "kneels" (ESPN). Plays are read in feed order.

- M1, kneel length by game clock: a kneel followed by one or more timeout rows and then the next snap in the same quarter. The clock is stopped by the timeout, so d = kneel clock - next snap clock. Values above 10 s are dropped (the nflverse histogram has no values between 9 and 13; they are timeouts called after the clock had already run). Pairs spanning the two-minute mark are dropped.
- M2, gap between consecutive kneels: the next row after a kneel is another kneel in the same quarter (no timeout, penalty or other row between). g = kneel 1 clock - kneel 2 clock = kneel length + run-off while the play clock counts down. Play clock left at the snap = 40 - (g - kneel length).
- Binding gaps. A last kneel before the clock runs out can be snapped at any moment, because the clock expires anyway. Counting those pairs understates the run-off (all consecutive pairs: median 38, IQR 30 to 41, n 423; the 291 pairs whose second kneel is last: median 35). The figure to use is the pairs where the second kneel is followed by another snap in the quarter ("binding"): the offense then gains by using the whole play clock. This filter was set after looking at the all-pairs histogram, which is bimodal.
- W measures (nflverse only): nflverse carries wall-clock timestamps to the millisecond, `time_of_day` (snap) and `end_clock_time` (end of play). W1 = end - snap of a kneel (kneel length without truncation). W2 = next snap - end of previous kneel, binding pairs only (the 40 s counts from the end of the play, rule 4-6-1). Margin = 40 - W2.
- Truncation: both clocks are floored to the second, so one reading is good to about 1 s; the mean is unbiased and the median is used.

## 2. Sources

1. nflverse play-by-play `play_by_play_2022/2023/2024.csv.gz` from github.com/nflverse/nflverse-data releases (tag pbp), REG and POST: 854 games, 1,333 kneel plays. Nothing from the repo's research/ folder could be reused: it holds no nflverse script or cached data (research/nflverse_baselines.py does not exist here), so everything was recomputed.
2. ESPN public play-by-play JSON (`site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=ID`, game ids from the ESPN scoreboard by date and teams). Sample: every nflverse game that holds a measurable sequence, 333 games, 918 kneel plays (nflverse has 914 in the same games). ESPN's clock is the clock at the snap, like nflverse.
3. Rule text and published description (cross-check, section 6).
4. College: sportsdataverse `espn_cfb_pbp` release (ESPN college play-by-play processed in cfbfastR style; `github.com/sportsdataverse/sportsdataverse-data/releases/download/espn_cfb_pbp/play_by_play_YYYY.parquet`). collegefootballdata.com answered 401 (API key needed, not used) and the sportsdataverse/cfbfastR-data repository is blocked in this session (403 on github.com and api.github.com).

Independence: nflverse and ESPN are separate publishers with separate files and rounding, but both may draw on the NFL game feed. The register counts them as two groups. The college file is ESPN's feed again; one group.

## 3. Pro, nflverse (n = kneel sequences)

| Measure | n | median | mean | IQR | notes |
| --- | --- | --- | --- | --- | --- |
| W1 kneel length, snap to end of play (s) | 1,073 | 0.75 | 0.90 | 0.63 to 0.93 | p5 0.43, p95 1.89; by season 0.79, 0.75, 0.73 |
| M1 kneel then timeout, clock difference (s) | 40 of 67 | 2 | 2.65 | 1 to 3 | max 8. The other 27 are 14 to 45 s: timeout called after the clock ran. Upper bound on the play (includes time to call the timeout, truncation). Cap 6, 8, 10 or 13 gives the same median 2 |
| M2 all consecutive pairs, gap (s) | 423 | 38 | 34.8 | 30 to 41 | contaminated by last-kneel pairs |
| M2 binding gap (s) | 132 | 41 | 40.2 | 40 to 42 | min 24, max 44. By season: 2022 median 41 (n 42), 2023 41 (n 52), 2024 41 (n 38) |
| M2 binding, run-off after the kneel = gap - 2 (s) | 132 | 39 | 38.2 | 38 to 40 | uses M1 median 2 |
| W3 binding, wall seconds snap to snap | 132 | 40.9 | 39.6 | 39.5 to 41.9 | agrees with the clock gap |
| W2 binding, wall seconds end of kneel to next snap | 105 | 39.87 | 38.9 | 38.2 to 40.6 | |
| Play clock left at the snap = 40 - W2 (s) | 105 | 0.13 | 1.13 | -0.64 to 1.76 | tail: a few early snaps (max 30.9) |

Decomposition of the 41 s: kneel 0.75 s (W1) + 40 s play clock - 0.13 s left = 40.6 s by timestamps; 41 s by whole-second clocks. Consistent within the 1 s truncation.

## 4. Pro, ESPN, same games (compared with nflverse on the same 333 games)

| Measure | ESPN n | ESPN median | mean | IQR | nflverse same games |
| --- | --- | --- | --- | --- | --- |
| M1 kneel then timeout (s) | 40 of 69 | 3 | 3.08 | 2 to 4 | n 40, median 2, mean 2.65, IQR 1 to 3 |
| M2 all consecutive pairs (s) | 418 | 38 | 35.3 | 30 to 41 | n 423, median 38, mean 34.8, IQR 30 to 41 |
| M2 binding gap (s) | 134 | 41 | 39.3 | 39 to 42 | n 132, median 41, mean 40.2, IQR 40 to 42 |
| M2 binding gap, 45 s cap | 133 | 41 | 39.2 | 39 to 42 | one gap of 48 dropped |
| Snap to snap by ESPN `wallclock` (whole s) | 134 | 41 | 40.3 | 40 to 42 | same pairs as the row above |

Pair-level agreement with nflverse (same quarter and kneel clock): M2 pairs 311 of 344 identical gaps (90%); M1 pairs 15 of 26 (58%). ESPN's timeout rows carry a different clock than nflverse (they equal the next snap clock in 33 of 69 cases, against 67 of 67 in nflverse), which is why ESPN's M1 median is 3 not 2. ESPN's binding sample has a few bad rows (min 2, max 48) that the nflverse file does not. The M2 binding median is 41 in both, with overlapping IQRs.

## 5. College (FBS and other ESPN-covered games in the file), 2022 to 2024

2,710 games, 2,605 kneel plays. Data quality is poor: ESPN's college feed often stamps several plays with one clock, so 109 consecutive kneel pairs have identical clocks (dropped) and the all-pairs gaps reach 120 s.

| Measure | n | median | mean | IQR |
| --- | --- | --- | --- | --- |
| M1 kneel then timeout (s) | 37 of 69 | 3 | 3.6 | 2 to 5 |
| M2 all consecutive pairs (s) | 553 | 48 | 55.0 | 38 to 72 |
| M2 binding gap (s), raw | 69 | 41 | 38.7 | 37 to 44 |
| M2 binding gap, 2024 only | 54 | 41 | 39.8 | 38 to 44.75 |
| M2 binding gap, drop gaps over 45 s (post hoc) | 58 | 40 | 35.8 | 35 to 42 |

The college snap-to-snap gap is about 40 to 41 s, matching the NFL value, but with one noisy feed. No second college publisher was reachable, so college is a single group. The NCAA play clock is also 40 s (F-rule-0008). No kneel length or snap margin was derived for college (no end-of-play timestamp; M1 median 3 is the same upper bound as in the pro data).

## 6. Rule text and published cross-check

- NFL 2026 rulebook, Rule 4, Section 6, Article 1 (read from /mnt/project-files/2026-nfl-rulebook.pdf): "It is a delay of the game if the ball is not put in play by a snap within 40 seconds after the start of the play clock. ... The 40-second interval starts when a play ends, unless Article 2 below applies." Register rows F-rule-0007 (pro) and F-rule-0008 (college) already carry this. So the play clock is 40 s from the end of the play; the measured snap-to-snap 41 s is 40 s plus a kneel of under a second, snapped with no play clock to spare.
- Ready-for-play article (rulebook line 453): a dead ball is ready for play while the 40-second play clock runs. Nothing in the rulebook gives a kneel length or a typical snap margin.
- Published description (secondary, no register value): Wikipedia "Quarterback kneel" says the play takes "a fraction of a second" after the snap, does not stop the clock, and that with the 40-second play clock and the two-minute warning "a team can run off over two minutes with three straight kneel-downs" if the defense has no timeouts. Three gaps of 41 s are 123 s: consistent. cfbtrack.com's NCAA kneel-out calculator states its 2 s snap-to-dead-ball is "an assumption, not an NCAA rule", so it is not a source. No published measurement of kneel length or snap margin was found.

## 7. Result for the parameters

- Snap-to-snap game clock per kneel with no stoppage: 41 s (pro: nflverse 41, ESPN 41; college 41, weak data). This is the quantity `kneelOut` needs.
- teaching.kneelPlaySeconds: 0.75 s median, mean 0.90 (nflverse timestamps, n 1,073). 1 s at whole seconds.
- teaching.snapMarginSeconds: 0.13 s median, mean 1.13 (n 105). 0 s at whole seconds.
- The clock-only decomposition (M1 d = 2 s, margin = d - 1 = 1 s) reproduces the old assumptions 2 and 1 but d is inflated by the time to call a timeout, so the timestamp values are preferred. Either pair gives 41 s per kneel, so `kneelOut` results do not change if the parameters become 1 and 0 (1 + 40 - 0 = 41); with 2 and 1 the sum is also 41.
- Register status: F-kneel-0001 "2 of 3" (nflverse, ESPN), F-kneel-0002 "1 of 3", F-kneel-0003 "1 of 3", F-kneel-0004 (college) "1 of 3".

## 8. Caveats

- ESPN sample games were chosen because nflverse shows a measurable sequence in them; the two sources are therefore compared on the same games, not on a random draw. The pro population is the whole of 2022 to 2024.
- M1 is small (40) because few kneels are followed at once by a timeout; W1 has 1,073 plays.
- A kneel at the two-minute mark or at the end of a quarter cannot be read for length (the clock stops for another reason or the quarter ends) and was excluded.
- 2022 to 2024 NFL rules; the 2026 rulebook play clock text is the same 40 s.

## 9. Reproduce

```
python3 -I research/kneel_clock.py nflverse /tmp/claude-0/kneel
python3 -I research/kneel_clock.py espn     /tmp/claude-0/kneel 1000
python3 -I research/kneel_clock.py college  /tmp/claude-0/kneel/cfb /path/to/pyarrow_dir
```
