# Pro Football Reference via Wayback (read 2026-11-30)

pro-football-reference.com is behind a Cloudflare check; archived copies on web.archive.org were read instead (Marlon's PC browser).

- `pfr-passing-play-type-<year>.tsv`: passing_advanced.htm "Play Type" table (Sports Info Solutions charting), 2019-2023.
  The archived 2024 and 2025 pages use the new single table without the Play Type tab.
- `play_type_shares.py` sums passers into league and team totals. Shares are per pass attempt (not per dropback).
- `pfr-team-alignment-2021-2024.tsv`: team season pages "Defensive Alignment" and "Offensive Scheme" lines.

Results (SIS via PFR, 2022-2023 unless noted):
- Play action share of attempts: 0.204 (2019 0.249, 2020 0.210, 2021 0.206, 2022 0.232, 2023 0.177).
- Wide zone PA teams (SF, LAR, MIA, GB, MIN): PA 0.243 = 1.19x league. Project F-playbook-0002 says 1.16x.
- RPO-heavy (IND, PHI, KC, GB): RPO 1.44x league (F-playbook-0006 says 1.82x; same direction). SIS tags far more RPOs (0.107 of attempts vs 0.046 of plays in FTN).
- 49ers RPO 0.66x league (F-playbook-0007 says 0.48x; same direction). Chiefs PA 0.87x (F-playbook-0008 says 0.85x).
- Base defensive alignment, team count: 2021 3-4 15 / 4-3 17; 2022 3-4 17 / 4-3 15; 2023 16/16; 2024 10/18 (4 pages 403).
