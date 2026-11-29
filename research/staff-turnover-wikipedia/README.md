# NFL club staff templates, Wikipedia revision history (read 2026-11-29)

Read in the built-in browser on Marlon's PC (the cloud gets HTTP 429 from en.wikipedia.org).
Method: for each club's `Template:<Club> staff` and each year 2010-2025, the MediaWiki API
(`action=query&prop=revisions&redirects=1&rvdir=older&rvlimit=1&rvstart=<year>-09-01T00:00:00Z`)
returned the last revision before 1 September. Lines starting with `*` were parsed:
- HC = first line whose label starts "Head coach" (not "assistant").
- S&C = first strength/conditioning/performance line whose label has no assistant/associate/
  nutrition/science/manager/analyst word (the head of the strength room).
`chains.txt` lists each club's HC and S&C names as year runs, plus the 16 revision ids
(2010..2025) so anyone can re-read the exact revision (`https://en.wikipedia.org/w/index.php?oldid=<id>`).
`rates.py` recomputes the rates from `chains.txt` (python3 -I rates.py).

Head athletic trainer, analytics director and game-management lines are too rarely present in
the templates (20, 31 and 22 usable year pairs) to give a rate; they stay unsourced.

Known parse/record faults, corrected in rates.py:
- Spelling/title-only changes (A. J./AJ Neibel, Thomas Stallworth/Dr., Kent Johnson/Johnston, Tom Kanavy/Kanavu) are not changes.
- Texans 2021 "Romeo Crennel" is a misparse (his label held "performance"); treated as Mike Eubanks.
- 49ers 2015 "Vacant": both pairs touching it are dropped.
- Templates can lag (an edit made the next spring shows the change a year late); this shifts
  years but not the overall rate much. The HC rate from the same data (22%) matches the real
  NFL head-coach change rate (~20%/yr), which suggests the templates are kept current.
