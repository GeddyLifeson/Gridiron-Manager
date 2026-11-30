"""Length of an undrafted player's first NFL contract (F-market-pay-0021).

Reads nflverse historical_contracts.parquet (OverTheCap). A player is undrafted when draft_round is empty; his first
contract is his earliest year_signed row. Two rows in the same year: the longer is the first (the shorter is a
re-signing after release). Prints shares of 1, 2, 3, 4+ years for first contracts signed in the draft year and later.
Usage: python3 -I first_contract_length.py <path to historical_contracts.parquet>
"""
import sys
import pandas as pd

c = pd.read_parquet(sys.argv[1])
u = c[c.draft_round.isna() & c.years.notna() & (c.years > 0)]
f = u.sort_values(['year_signed', 'years'], ascending=[True, False], kind='stable').groupby('otc_id').head(1)
f = f[f.year_signed.between(2015, 2025)]
k = f.year_signed - f.draft_year
for label, s in (('draft year', f[k == 0]), ('later', f[k >= 1])):
    y = s.years.clip(upper=4)
    print(label, 'n', len(s), ' '.join(f"{v}{'+' if v == 4 else ''}y {(y == v).mean():.3f}" for v in (1, 2, 3, 4)))
