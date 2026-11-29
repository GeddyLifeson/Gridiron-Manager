# Head coach share of team point margin, NFL vs FBS, by Berry and Fowler's RIFLE method (rifle.py).
# Independent recomputation for F-coach-effect-0005 (facts/coach-effect.json). Run: python3 measure.py
# Downloads (keyless, public): nflverse games.csv (scores and head coach per game), cfbfastR-data schedules
# (FBS scores), Wikidata head coach (P286) of each college team-season item (instance of Q26895936).
# Writes nfl_team_seasons.csv, fbs_team_seasons.csv and results.json next to this file. Downloads are cached in ./cache.
import os, sys, json, unicodedata, urllib.request, urllib.parse
import numpy as np, pandas as pd
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from rifle import residualize, rifle
CACHE = os.path.join(HERE, 'cache'); os.makedirs(CACHE, exist_ok=True)
UA = {'User-Agent': 'gridiron-research/0.1 (one-off research script)'}
NFL_URL = 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv'
CFB_URL = 'https://raw.githubusercontent.com/sportsdataverse/cfbfastR-data/main/schedules/csv/cfb_schedules_{y}.csv'
WD_Q = ('SELECT ?item ?itemLabel ?club ?clubLabel ?date ?coach ?coachLabel WHERE { ?item wdt:P31 wd:Q26895936 ; wdt:P585 ?date . '
        'FILTER(YEAR(?date) >= 2001 && YEAR(?date) <= 2025) OPTIONAL { ?item wdt:P5138 ?club } OPTIONAL { ?item wdt:P286 ?coach } '
        'SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }')
WD_URL = 'https://query.wikidata.org/sparql?' + urllib.parse.urlencode({'query': WD_Q})
CFB_YEARS = (2001, 2017)  # Wikidata coach coverage is 88-95% of FBS teams a year here and thin after 2017
NFL_YEARS = (2001, 2017)

def fetch(url, name, headers=None):
    p = os.path.join(CACHE, name)
    if not os.path.exists(p):
        req = urllib.request.Request(url, headers=dict(UA, **(headers or {})))
        with urllib.request.urlopen(req, timeout=120) as r, open(p, 'wb') as f: f.write(r.read())
    return p

def nfl_games():
    g = pd.read_csv(fetch(NFL_URL, 'nfl_games.csv')); g = g[g.home_score.notna() & (g.season <= 2025)]
    FR = {'STL': 'LA', 'SD': 'LAC', 'OAK': 'LV'}  # relocated franchises keep one id
    rows = []
    for side, opp, h in (('home', 'away', 1), ('away', 'home', -1)):
        rows.append(pd.DataFrame({'season': g.season.values, 'team': g[side + '_team'].replace(FR).values, 'opp': g[opp + '_team'].replace(FR).values,
            'coach': g[side + '_coach'].values, 'home': np.where(g.location == 'Neutral', 0, h), 'y': (g[side + '_score'] - g[opp + '_score']).values}))
    return pd.concat(rows, ignore_index=True)

def norm(s): return unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
ALIAS = {'App State': 'Appalachian State Mountaineers football', 'Appalachian State': 'Appalachian State Mountaineers football',
 'Connecticut': 'UConn Huskies football', 'UConn': 'UConn Huskies football', 'Florida International': 'FIU Panthers football', 'FIU': 'FIU Panthers football',
 "Hawai'i": 'Hawaii Rainbow Warriors football', 'Hawaii': 'Hawaii Rainbow Warriors football',
 'Louisiana Monroe': 'Louisiana–Monroe Warhawks football', 'UL Monroe': 'Louisiana–Monroe Warhawks football',
 'Massachusetts': 'UMass Minutemen football', 'UMass': 'UMass Minutemen football', 'Miami': 'Miami Hurricanes football',
 'Miami (OH)': 'Miami RedHawks football', 'New Mexico State': 'New Mexico State Aggies football',
 'Southern Mississippi': 'Southern Miss Golden Eagles football', 'Southern Miss': 'Southern Miss Golden Eagles football',
 'Kent State': 'Kent State Golden Flashes football', 'Minnesota': 'Minnesota Golden Gophers football', 'Missouri': 'Missouri Tigers football',
 'North Carolina': 'North Carolina Tar Heels football', 'Texas': 'Texas Longhorns football', 'Tulsa': 'Tulsa Golden Hurricane football',
 'UT San Antonio': 'UTSA Roadrunners football', 'UTSA': 'UTSA Roadrunners football', 'Louisiana': "Louisiana Ragin' Cajuns football"}
BLOCK = {'state', 'a&m', 'tech', 'christian', 'city', 'southern', 'atlantic', 'international', 'central', 'golden'}

def cfb_games():
    wd = pd.read_csv(fetch(WD_URL, 'wikidata_cfb_coaches.csv', {'Accept': 'text/csv'})); wd['season'] = wd.date.str[:4].astype(int)
    clubs = sorted(set(c for c in wd.clubLabel.dropna() if c.endswith(' football')))
    def club_for(t):
        if t in ALIAS: return ALIAS[t]
        k = norm(t) + ' '
        out = [c for c in clubs if norm(c).startswith(k) and norm(c)[len(k):].split(' ')[0] not in BLOCK]
        return out[0] if len(out) == 1 else None
    g = pd.concat([pd.read_csv(fetch(CFB_URL.format(y=y), f'cfb_{y}.csv')) for y in range(2001, 2026)])
    g = g[(g.home_division == 'fbs') & (g.away_division == 'fbs') & g.home_points.notna() & g.away_points.notna()]
    names = pd.concat([g[['home_id', 'home_team']].set_axis(['id', 'name'], axis=1), g[['away_id', 'away_team']].set_axis(['id', 'name'], axis=1)]).drop_duplicates()
    idclub = {}
    for i, grp in names.groupby('id'):  # team ids are stable; names change over the years
        cs = {club_for(n) for n in grp.name}; cs.discard(None)
        idclub[i] = cs.pop() if len(cs) == 1 else None
    miss = sorted(set(names[names.id.map(idclub).isna()].name))
    if miss: print('unmatched FBS names:', miss)
    rows = []
    for side, opp, h in (('home', 'away', 1), ('away', 'home', -1)):
        rows.append(pd.DataFrame({'season': g.season.values, 'team': g[side + '_id'].astype(str).values, 'opp': g[opp + '_id'].astype(str).values,
            'home': np.where(g.neutral_site.astype(str).str.upper() == 'TRUE', 0, h), 'y': (g[side + '_points'] - g[opp + '_points']).values,
            'club': g[side + '_id'].map(idclub).values}))
    t = pd.concat(rows, ignore_index=True)
    co = wd[wd.clubLabel.notna()].groupby(['clubLabel', 'season']).coachLabel.agg(lambda s: ' / '.join(sorted(set(s.dropna())))).reset_index()
    co.loc[co.coachLabel == '', 'coachLabel'] = None
    return t.merge(co.rename(columns={'clubLabel': 'club', 'coachLabel': 'coach'}), on=['club', 'season'], how='left')

def team_seasons(games, lo, hi):
    r, b_opp, b_home = residualize(games[(games.season >= lo) & (games.season <= hi)])
    ts = r.groupby(['team', 'season']).agg(res=('res', 'mean'), games=('y', 'size'), n_coach=('coach', 'nunique'),
        coach=('coach', lambda s: s.value_counts().index[0] if s.notna().any() else None)).reset_index()
    return ts, float(b_opp), float(b_home)

if __name__ == '__main__':
    NP, NS, NPS = 2000, 200, 100
    res = {}
    def run(name, games, lo, hi, drop_multi=False, save=None):
        ts, bo, bh = team_seasons(games, lo, hi)
        cov = float(ts.coach.notna().mean())
        ts = ts[ts.coach.notna()]
        if drop_multi: ts = ts[ts.n_coach == 1]
        if save: ts.round(4).to_csv(os.path.join(HERE, save), index=False)
        out = rifle(ts.copy(), np.random.default_rng(1), n_perm=NP, n_sim=NS, n_perm_sim=NPS)
        out.update(opp_coef=bo, home_coef=bh, mean_games=float(ts.games.mean()), coach_coverage=cov)
        res[name] = out
        print(name, {k: round(v, 3) if isinstance(v, float) else v for k, v in out.items() if k != 'curve'}, flush=True)
    nfl, cfb = nfl_games(), cfb_games()
    run('nfl_2001_2017', nfl, *NFL_YEARS, save='nfl_team_seasons.csv')
    run('cfb_2001_2017', cfb, *CFB_YEARS, save='fbs_team_seasons.csv')
    run('nfl_1999_2025', nfl, 1999, 2025)
    run('nfl_2001_2017_one_coach_seasons', nfl, *NFL_YEARS, drop_multi=True)
    a, b = res['cfb_2001_2017'], res['nfl_2001_2017']
    res['summary'] = dict(prop_ratio=a['prop'] / b['prop'], sd_ratio=float(np.sqrt(a['prop'] / b['prop'])),
                          coach_sd_points_ratio=a['coach_sd_points'] / b['coach_sd_points'])
    print(res['summary'])
    json.dump(res, open(os.path.join(HERE, 'results.json'), 'w'), indent=1)
