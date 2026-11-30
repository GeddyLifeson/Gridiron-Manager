# Wayback club coaches pages, 2018-2025 (read 2026-11-30)

Source: web.archive.org captures nearest 15 September of https://www.<club>.com/team/coaches-roster/ for 32 clubs, 2018-2025,
fetched in Marlon's PC browser (Claude app) with `wayback-grabber.js` (same-origin fetch from a web.archive.org tab; the cloud gets 403).
248 of 256 club-years returned a page (8 were 404). Only role rows matching strength/performance/head coach/game management/analytics/
medical words were kept: `club-staff-roles-2018-2025.tsv`.

`recount.py` compares consecutive years (pairs whose captures differ). Head of strength = one name per year, ranked
"head ... strength" > director of strength/performance > other strength/conditioning titles; assistants, science, therapy excluded.

| measure | count | rate |
|---|---|---|
| head coach changed (sanity check, real NFL ~0.20) | 42/199 | 0.21 |
| head of strength changed, any year | 29/154 | 0.19 (floor 19/154 = 0.12 if any staff overlap counts as no change) |
| ... when head coach changed | 13/27 | 0.48 |
| ... when head coach stayed | 14/118 | 0.12 |
| game-management titled coach changed (both years listed) | 3/24 | 0.13 (small n) |

Clubs listing a game-management title: 2018 1, 2019 2, 2020 3, 2021 2, 2022 5, 2023 8, 2024 11, 2025 12 (of 31 readable).

Known noise: some pages list several strength titles (Steelers 2023-24, Ravens 2024) so a few "changes" may be title shuffles.
Same publisher as the 2026 club-site check, so it counts in the `nfl-club-sites` group, not a third group.
