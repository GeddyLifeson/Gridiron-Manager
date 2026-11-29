# NFL club websites: head of strength and head coach, 2026 vs the 2025 Wikipedia template (read 2026-11-29)

Each club's https://www.<club>.com/team/coaches-roster/ page was fetched from the cloud (curl) and tag-stripped (pages/).
For each club the 2025 name from research/staff-turnover-wikipedia/chains.txt was looked for on the 2026 page.
Same person still listed = no change; a different person in the head strength / performance role = change;
page with no strength section (or 404) = unknown. Table: snapshot-2026-11-29.tsv.

Result: 23 readable clubs, 7 changes (0.30). Head coach changed at 9 of them: 2 strength changes (0.22).
Head coach stayed at 14: 5 changes (0.36). The overall rate brackets the 2010-2025 Wikipedia figure (0.21);
the head-coach split does not match the Wikipedia split (0.51 / 0.13) and is flagged in the fact notes.

Caveat: the Wikipedia 2025 KC entry (Rick Burkholder) is the VP of sports medicine, a template parse fault;
the KC club page lists Burkholder and the head S&C Ryan Reynolds, so KC counts as no change either way.
