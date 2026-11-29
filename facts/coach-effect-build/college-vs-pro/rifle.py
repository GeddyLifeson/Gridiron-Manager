# Berry & Fowler RIFLE method (2019 MIT Sloan paper, section 3 and 4.1), reimplemented.
# 1. Residualize game-team outcome on opponent quality (opponent's mean outcome in its other games that season),
#    season fixed effects and a home indicator. 2. Average to team-season.
# 3. R-squared of coach fixed effects. 4. Permute coach tenures as blocks within each team, record R-squared.
# 5. Effect size: simulate outcomes with a known coach share p on the real coach structure and interpolate
#    the observed (real minus mean permuted) R-squared gap, as B&F's Figure 2.
import numpy as np, pandas as pd

def residualize(games):
    # games: one row per team per game: season, team, opp, home (1/0/-1 neutral=0), y
    g = games.copy()
    tot = g.groupby(['season', 'team']).y.agg(['sum', 'count'])
    pair = g.groupby(['season', 'team', 'opp']).y.agg(['sum', 'count'])
    # opponent's mean outcome in its games that season not against this team
    k_opp = pd.MultiIndex.from_arrays([g.season, g.opp])
    k_pair = pd.MultiIndex.from_arrays([g.season, g.opp, g.team])
    s = tot['sum'].reindex(k_opp).values - pair['sum'].reindex(k_pair).values
    c = tot['count'].reindex(k_opp).values - pair['count'].reindex(k_pair).values
    g['oppq'] = np.where(c > 0, s / np.where(c > 0, c, 1), np.nan)
    g = g[g.oppq.notna()].copy()
    X = np.column_stack([np.ones(len(g)), g.oppq.values, g.home.values] +
                        list(pd.get_dummies(g.season, drop_first=True, dtype=float).values.T))
    b, *_ = np.linalg.lstsq(X, g.y.values, rcond=None)
    g['res'] = g.y.values - X @ b
    return g, b[1], b[2]

def r2_groups(y, codes, n):
    # R-squared of y on group dummies = 1 - within SS / total SS (codes: int labels 0..n-1)
    cnt = np.bincount(codes, minlength=n); sm = np.bincount(codes, y, minlength=n)
    m = sm / np.maximum(cnt, 1)
    return 1 - ((y - m[codes]) ** 2).sum() / ((y - y.mean()) ** 2).sum()

def spell_table(ts):
    ts = ts.sort_values(['team', 'season']).reset_index(drop=True)
    new = (ts.coach != ts.groupby('team').coach.shift()) | (ts.season != ts.groupby('team').season.shift() + 1)
    ts['spell'] = new.groupby(ts.team).cumsum()
    ts['ccode'] = pd.factorize(ts.coach)[0]
    return ts

def block_plan(ts):
    # per team: row indices in season order, block coach codes, block lengths
    plan = []
    for _, g in ts.groupby('team', sort=False):
        b = g.groupby('spell', sort=True)
        plan.append((g.index.values, b.ccode.first().values, b.size().values))
    return plan

def permute(plan, n_rows, rng):
    # reorder each team's coach tenure blocks; each block keeps its coach label and length
    lab = np.empty(n_rows, dtype=np.int64)
    for idx, codes, lens in plan:
        o = rng.permutation(len(codes))
        lab[idx] = np.repeat(codes[o], lens[o])
    return lab

def gap(y, ts, plan, rng, n_perm):
    n = int(ts.ccode.max()) + 1; codes = ts.ccode.values
    real = r2_groups(y, codes, n)
    perm = np.array([r2_groups(y, permute(plan, len(ts), rng), n) for _ in range(n_perm)])
    return real, perm

def rifle(ts, rng, n_perm=2000, grid=np.arange(0.0, 0.61, 0.05), n_sim=200, n_perm_sim=100):
    ts = spell_table(ts)
    y = ts.res.values.astype(float)
    plan = block_plan(ts)
    real, perm = gap(y, ts, plan, rng, n_perm)
    d = real - perm.mean()
    coaches = int(ts.ccode.max()) + 1
    curve = []
    for p in grid:
        ds = []
        for _ in range(n_sim):
            fx = rng.standard_normal(coaches)
            ysim = np.sqrt(p) * fx[ts.ccode.values] + np.sqrt(1 - p) * rng.standard_normal(len(ts))
            r, pr = gap(ysim, ts, plan, rng, n_perm_sim)
            ds.append(r - pr.mean())
        curve.append(float(np.mean(ds)))
    prop = float(np.interp(d, curve, grid))
    return dict(r2_real=float(real), r2_perm_mean=float(perm.mean()), r2_gap=float(d),
                p_value=float((perm >= real).mean()), prop=prop,
                coach_sd_points=float(np.sqrt(prop) * y.std()), outcome_sd=float(y.std()),
                curve=dict(zip([round(float(x), 2) for x in grid], curve)),
                n_team_seasons=len(ts), n_teams=int(ts.team.nunique()), n_coaches=coaches,
                n_spells=int(ts.groupby('team').spell.max().sum()), seasons=f'{ts.season.min()}-{ts.season.max()}')
