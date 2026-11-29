# Special teams coordinators let go under head coaches who stayed (2026-11-29)

Question: how often does an NFL head coach who keeps his job let his special teams coordinator (STC) go, and what
does it follow? Feeds K7.6.1 TO-33 (`coach.stcLetGoLosing`, `coach.stcLetGoOther`) and facts
F-assistant-review-0017 and 0018.

## Data
- Staff boxes: the "final staff" list of every "<year> <team> season" Wikipedia page, 32 teams x 2012-2025
  (448 pages, raw wikitext read 2026-11-29; `fetch.py`, `coords.py`). The STC is the line whose role (split on "/")
  is "special teams coordinator" or "special teams"; the head coach is the infobox `coach` field.
- Team-offseason y->y+1 counts when the season-y infobox names one head coach and the same man starts y+1:
  319 team-offseasons (`transitions.py`). STC changed when the season-y STC is not the first STC on the y+1 box: 57.
- Reasons: one news source per change, found by two research passes (Sonnet, WebSearch/WebFetch, read 2026-11-29),
  in `stc_departures.csv` (URL, date, quote; "snippet only" where only a headline was read). Column `status_used`
  is what the counts use: 5 dated during the season (S06, S19, S28, S53, S54) are `fired_in_season`; 4 are not
  departures (S07 and S32 moved inside the staff, S29 reassigned to analyst, S34 Blackburn was fired in December
  2025, so he was on staff through the 2025 season).
- Team records: nflverse `games.csv` regular seasons. Special teams EPA per game: nflverse play-by-play 2011-2025,
  kickoff/punt/field goal/extra point plays, EPA to the possession team and minus to the defense (`st_epa.py`,
  `st_epa.json`). Spot check: 2021 Packers 3rd worst (the 2021 page cites them 32nd by Football Outsiders DVOA and
  Rick Gosselin), 2024 49ers worst (their STC was let go that winter).
- Per-row output: `stc_rows.csv` (`stc_rate.py`).

## Results (319 team-offseasons)
| Outcome | Count | Rate |
|---|---|---|
| Fired / not retained in the offseason | 26 | 8.2% |
| plus in-season firings | 31 | 9.7% |
| plus "parted ways" (3) | 29 | 9.1% (offseason) |
| Lateral move 10, retired 5, promoted 2, health 1, resigned 1 | | |

- 2012-2021 only (no overlap with the first tally's 2022-2025 window): 19 of 243 = 7.8%.
- After a losing season: 14 of 106 = 13.2%. After a season that was not losing: 12 of 213 = 5.6%.
- Special teams unit (EPA per game against 0, the league mean by construction): below the mean 20 of 163 = 12.3%,
  above 6 of 156 = 3.8%. Below the mean and worse than the season before: 13 of 113 (11.5%); the rest 13 of 206
  (6.3%). 20 of the 26 fired STCs had a unit below the mean; their ranks (1 best, 32 worst): 1, 2, 6, 7, 14, 15, 15,
  16, 18, 19, 20, 23, 24, 24, 26, 26, 27, 28, 28, 30, 31, 31, 31, 31, 32, 32.

## Cross-checks (independent counts)
- First tally (12 retained teams, 2022-2025 boxes, `../tally.csv`): DeCamillis, Priefer, Smiley fired, plus
  Schneider (49ers 2024->25) found fired by the unknowns re-pass (`../unknowns-repass.csv`): 4 of 36 = 11.1%
  (3 of 36 = 8.3% before the re-pass).
- League trackers (Fox Sports + NFL.com, `/mnt/project-files/research/assistant-departures-second-count-2026-11-29.md`):
  2025 Smiley, Kotwica, Crossman; 2026 McGaughey (NFL.com only): 3 of 47 = 6.4% strict, 4 of 47 = 8.5%.
- The three counts (different years, teams and source types) give 6.4% to 11.1%; this one, the largest, 8.2%.

## Use in the game
World games keep only scores, so the game cannot read a kicking-game score. TO-33 reads the team record instead:
0.132 after a losing season, 0.056 otherwise (about 8% a year when a third of teams lose). The kicking game is the
real driver (12.3% v 3.8%); if games ever keep special teams results, a unit rule like TO-32 should replace it.

## Cautions
- Most reasons rest on headlines (search-result titles) read through a small model; the per-row file says which.
- Box diffs miss an STC fired and replaced inside one off-season box pair only if names repeat; name variants were
  checked by hand (Ventrone appears as Raymond, Ray and Bubba).
- The losing split is not sourced twice (one dataset); the overall rate is.
