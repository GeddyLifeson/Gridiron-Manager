# Assistant-coach departures under retained NFL head coaches

Derived from `tally.csv` (same folder). Built 2026-11-29. Every number below is computed from that file; nothing is filled from memory. Anything not found is marked `unknown`.

## Sample and method

- 12 teams whose head coach was the same man at the end of the 2022, 2023, 2024 and 2025 seasons (checked on each Wikipedia season page's staff box): Chiefs (Reid), Steelers (Tomlin), Ravens (Harbaugh), Rams (McVay), 49ers (Shanahan), Vikings (O'Connell), Eagles (Sirianni), Bengals (Taylor), Lions (Campbell), Packers (LaFleur), Bills (McDermott), Browns (Stefanski). The Giants were dropped: Daboll was fired in November 2025, so their 2025 box is not a retained-coach staff.
- 36 team-offseasons (12 teams x 2022->23, 2023->24, 2024->25). Staff list = the "Staff" box of each "20XX <Team> season" Wikipedia page (read as raw wikitext), head coach excluded, strength and front-office sections excluded. That is 790 assistant-slots on the "before" lists (about 22 per team).
- A departure = a name on the year-N box and not on the year-N+1 box. 200 departures found. 3 of them were in-season firings, not offseason moves (Canada and Dorsey, fired during the 2023 season; Blackburn, fired Dec 2025); they are in the CSV as `fired_in_season` and are left out of all offseason counts. That leaves 197 offseason departures.
- Pro Football Reference staff pages returned HTTP 403, so they were not used.
- One news source was searched per departure, mostly team-level roundups that name several people. Page text was read through WebFetch summaries (a small model), so every quote is a "secondary summary", not primary text. Some rows rest on a search-result headline only; those say so in `source_quote` ("headline only", "URL slug only", "page not read").
- `status` values: `fired_not_retained` (source says fired, dismissed, not retained, contract not renewed, "moved on from"); `promoted_elsewhere` (higher title or college coordinator/head job); `lateral_move` (same-rank job elsewhere); `retired`; `other_year_off`; `separation_unclear` (parted ways, mutual, contract expired, no initiator stated); `left_other_job_role_unknown`; `fired_in_season`; `unknown` (no reason found).
- Two columns were added after `source_quote`: `tenure_in_staff_boxes` and `team_record_year_N`.

## Counts per offseason (offseason departures only)

| Offseason | Departures | Fired/not retained | Promoted | Lateral | Retired | Unclear / other job / year off | Unknown |
|---|---|---|---|---|---|---|---|
| 2022->2023 | 63 | 10 | 12 | 6 | 1 | 7 | 27 |
| 2023->2024 | 69 | 10 | 12 | 4 | 1 | 9 | 33 |
| 2024->2025 | 65 | 14 | 8 | 3 | 2 | 3 | 35 |
| All | 197 | 34 | 32 | 13 | 4 | 19 | 95 |

(Unclear / other = `separation_unclear` 14 + `left_other_job_role_unknown` 4 + `other_year_off` 1.)

## Headline rates

- Fired per staff-slot-year: 34 / 790 = 0.043, about 4.3 percent of a staff per offseason. By offseason: 10/260 = 3.8%, 10/264 = 3.8%, 14/266 = 5.3%. This is a lower bound: 95 departures have no reason found.
- Upper bound if every `separation_unclear` were a firing: (34+14) / 790 = 6.1%.
- Share of departures that were firings: 34 / 197 = 17.3% of all departures. Among the 102 departures with a known reason: 34 / 102 = 33.3%.
- Per team, fired / staff-slots over the three offseasons (confirmed firings only): Chiefs 0/65, Lions 0/67, Vikings 1/74 (1.4%), Ravens 2/71, 49ers 2/71, Eagles 2/68, Packers 2/70, Bills 2/61 (2.8-3.3%), Rams 5/66 (7.6%), Steelers 5/55 (9.1%), Bengals 6/58 (10.3%), Browns 7/64 (10.9%). Three offseasons per team, so each figure rests on very few events.
- If QC, analyst, fellow, consultant, senior-assistant and assistant-position titles are dropped (96 departures remain): 28 fired of 96 (29%), but 34 fired overall includes 6 from that excluded group.
  Note: this filter is a title-text match and is rough.

## Fired assistants: one year vs two or more

"Tenure" is only what the 2022-2025 end-of-season boxes show (a window, not true tenure). Of the 34 firings:

- 1 year in window (new on the year-N box): 6 (DeLeone, Mallory, Wilks, Desai, Dorsey, Dickerson).
- 2 or more years in window: 18 (8 on two boxes, 10 on all three: Grady Brown, Sorensen, six Bengals, Rebrovich, Smiley).
- Unknown (2022->23 firings, box window starts 2022): 10 (five Rams, Olsavsky, Donatell, Salgado, Woods, Priefer).

## After one poor year vs two

Team record in year N comes from each season page's infobox. No team in this sample had two consecutive losing seasons across 2022-2025 (the only losing years: Browns 2022 7-10 and 2024 3-14, Packers 2022 8-9, Rams 2022 5-12, Vikings 2023 7-10, 49ers 2024 6-11), so the "after two consecutive poor years" count is 0 of 34 and no rate can be drawn for that case.

- 10 of the 34 firings came after a losing year N: Rams 2022 (5 fired), Browns 2022 (2), Browns 2024 (2), 49ers 2024 (Sorensen). The other 24 came after a winning-record year.
- 39 of 197 departures overall followed a losing year; of those 10 were firings (26%), against 24 of 158 (15%) after a winning year. Small numbers, one team (Rams) supplies half.
- Firings also follow winning or .500 years (Bengals six fired after 9-8, Bills Smiley after 13-4).

## Gaps and cautions

- 95 of 197 offseason departures (48%) have no reason found. Most are position coaches, QC and assistants that roundups did not mention. These need a second pass (team sites, local papers).
- Wikipedia staff boxes are end-of-season snapshots: someone fired mid-season N+1 and not replaced in the box, or added and dropped within a season, would be missed. Boxes can also lag real hires. Name-variant matches were handled by hand for a few cases; there may be a few false departures (for example Kevin Rogers, Browns 2022->23, whom SI says moved to a senior assistant role) or misses (similar names).
- Evidence quality: all page reads were summaries by a small model. Where I could not open a page the row says so. Sorensen (49ers 2024->25) and the Lions' Bly/Scott rest on headlines.
- Classification of lateral vs promoted is a judgement call (for example a safeties coach becoming a defensive backs coach counted as lateral).
- Only 12 teams, 3 offseasons, one team-level source each. Not checked against an independent group, so the derived facts rows are "1 of 3".
