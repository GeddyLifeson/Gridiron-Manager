# Age by injury region PER SNAP from nflverse public data (regular season 2021-2024), position-adjusted.
# Companion to nflverse-camp-age.py (same out definition, episode rule and regions; reuses its helpers by text).
#   python3 -I scripts/research/nflverse-age-per-snap.py [DATA_DIR] [FIRST-LAST]   (default 2021-2024; 2016-2020 is the
#   out-of-sample span, written to nflverse-age-per-snap.2016-2020.out.json)
# DATA_DIR holds injuries_YYYY.csv, roster_weekly_YYYY.csv and snap_counts_YYYY.csv from
#   https://github.com/nflverse/nflverse-data/releases/download/{injuries,weekly_rosters,snap_counts}/<file>.csv
# A game injury: an in-season out episode (weeks 2-18) whose player took snaps in the club's game the week before it
# started. Exposure: every player-game's snaps (offense + defense + special teams), by age band and position group.
# Ratio: observed starts in a band over the starts expected from the band's snaps at each position group's own rate
# (indirect standardisation), so the young players' extra special-teams and skill-position snaps do not read as age.
import collections, csv, datetime, json, math, sys

D = (sys.argv[1] if len(sys.argv) > 1 else '/tmp/claude-0/nv').rstrip('/') + '/'
SPAN = sys.argv[2] if len(sys.argv) > 2 else '2021-2024'
YEARS = tuple(range(int(SPAN.split('-')[0]), int(SPAN.split('-')[1]) + 1))
OUT = __file__.replace('.py', '.out.json' if SPAN == '2021-2024' else f'.{SPAN}.out.json')
src = open(__file__.replace('nflverse-age-per-snap.py', 'nflverse-camp-age.py')).read()
ns = {}
ns['collections'] = collections
exec(src[src.index('REGION = '):src.index('camp = []')], ns)  # REGION, BANDS, region(), runs(), band()
region, runs, band = ns['region'], ns['runs'], ns['band']
GROUP = {'QB': 'QB', 'RB': 'RB', 'FB': 'RB', 'WR': 'WR', 'TE': 'TE', 'T': 'OL', 'G': 'OL', 'C': 'OL', 'OL': 'OL', 'DE': 'DL', 'DT': 'DL', 'NT': 'DL',
         'DL': 'DL', 'LB': 'LB', 'ILB': 'LB', 'OLB': 'LB', 'MLB': 'LB', 'CB': 'DB', 'S': 'DB', 'FS': 'DB', 'SS': 'DB', 'DB': 'DB', 'K': 'ST', 'P': 'ST', 'LS': 'ST'}

snaps = collections.Counter()   # (band, group) -> snaps
starts = collections.Counter()  # (band, group, region) -> game-injury starts
other = 0
for y in YEARS:
    birth, pfr_of, grp = {}, {}, {}
    out = collections.defaultdict(set)
    team_of, why = collections.defaultdict(dict), {}
    for r in csv.DictReader(open(D + f'roster_weekly_{y}.csv')):
        if r['game_type'] != 'REG': continue
        p, w = r['gsis_id'], int(r['week'])
        if r['birth_date']: birth[p] = datetime.date.fromisoformat(r['birth_date'])
        if r['pfr_id']: pfr_of[p] = r['pfr_id']
        grp[p] = GROUP.get(r['position'], grp.get(p))
        if r['status'] == 'RES' and r['status_description_abbr'] in ('R01', 'R48'): out[p].add(w)
        team_of[p][w] = r['team']
    for r in csv.DictReader(open(D + f'injuries_{y}.csv')):
        if r['game_type'] != 'REG' or r['report_status'] not in ('Out', 'Doubtful'): continue
        p, w = r['gsis_id'], int(r['week'])
        out[p].add(w); why[(p, w)] = r['report_primary_injury']
    played = collections.defaultdict(int)  # (pfr, week) -> snaps
    for r in csv.DictReader(open(D + f'snap_counts_{y}.csv')):
        if r['game_type'] != 'REG': continue
        played[(r['pfr_player_id'], int(r['week']))] += int(float(r['offense_snaps'] or 0)) + int(float(r['defense_snaps'] or 0)) + int(float(r['st_snaps'] or 0))
    gsis_of = {v: k for k, v in pfr_of.items()}
    age = lambda p: min(max(int((datetime.date(y, 9, 1) - birth[p]).days / 365.25), 22), 40)
    for (pfr, w), n in played.items():
        p = gsis_of.get(pfr)
        if p is None or p not in birth or grp.get(p) is None or n <= 0: continue
        snaps[(band(age(p)), grp[p])] += n
    for p, ws in out.items():
        if p not in birth or grp.get(p) is None or p not in pfr_of: continue
        for run in runs(ws):
            if run[0] == 1: continue
            if played.get((pfr_of[p], run[0] - 1), 0) <= 0: other += 1; continue
            reg = region(next((why[(p, w)] for w in run if (p, w) in why), ''))
            starts[(band(age(p)), grp[p], reg)] += 1

bands = [f'{lo}-{hi}' if hi < 40 else f'{lo}+' for lo, hi in ns['BANDS']]
groups = sorted({g for _, g in snaps})
regions = sorted({r for _, _, r in starts})


def table(keep):
    rows = {}
    for reg in regions + ['ALL']:
        obs = lambda b, g: sum(v for (bb, gg, rr), v in starts.items() if bb == b and gg == g and keep(rr, reg))
        rate = {g: sum(obs(b, g) for b in bands) / max(1, sum(snaps[(b, g)] for b in bands)) for g in groups}
        row = {}
        for b in bands:
            o = sum(obs(b, g) for g in groups)
            e = sum(snaps[(b, g)] * rate[g] for g in groups)
            if e <= 0: continue
            lo, hi = (max(0, o - 1.96 * math.sqrt(o)) / e, (o + 1.96 * math.sqrt(o)) / e) if o > 0 else (0, 3.69 / e)
            row[b] = {'obs': o, 'ratio': round(o / e, 2), 'ci95': [round(lo, 2), round(hi, 2)]}
        rows[reg] = row
    return rows


res = {
    'gameInjuryStarts': sum(starts.values()), 'startsWithoutSnapsWeekBefore': other,
    'snapsByBand': {b: sum(snaps[(b, g)] for g in groups) for b in bands},
    'per1000SnapsAll': round(1000 * sum(starts.values()) / sum(snaps.values()), 3),
    'ratioByRegion': table(lambda rr, reg: reg == 'ALL' or rr == reg),
}
json.dump(res, open(OUT, 'w'), indent=1)
print(json.dumps({k: v for k, v in res.items() if k != 'ratioByRegion'}))
for reg, row in res['ratioByRegion'].items():
    print(f"{reg:12s}", '  '.join(f"{b} {v['ratio']:.2f} [{v['ci95'][0]:.2f},{v['ci95'][1]:.2f}] n{v['obs']}" for b, v in row.items()))

# Log-linear age slope per region (per year of age, centred at 26): one-parameter Poisson fit of the band counts on the
# position-expected counts, band mid-ages 23, 26, 29, 33. Newton steps on the score; SE from the information.
MID = {'22-24': 23, '25-27': 26, '28-30': 29, '31+': 33}
slopes = {}
for reg, row in res['ratioByRegion'].items():
    pts = [(MID[b] - 26, v['obs'], v['obs'] / v['ratio'] if v['ratio'] > 0 else None) for b, v in row.items()]
    if any(e is None for _, _, e in pts):
        # A zero band: rebuild its expected count from the other bands' ratios is not possible; use the raw rows.
        pts = [(x, o, e) for x, o, e in pts if e is not None]
    b = 0.0
    for _ in range(50):
        u = sum(x * (o - e * math.exp(b * x)) for x, o, e in pts)
        i = sum(x * x * e * math.exp(b * x) for x, o, e in pts)
        b += u / i
    se = 1 / math.sqrt(sum(x * x * e * math.exp(b * x) for x, o, e in pts))
    slopes[reg] = {'perYear': round(b, 4), 'se': round(se, 4), 'z': round(b / se, 2), 'n': sum(o for _, o, _ in pts)}
res['slopePerYear'] = slopes
json.dump(res, open(OUT, 'w'), indent=1)
for reg, s in slopes.items(): print(f"{reg:12s} slope {s['perYear']:+.4f}/yr  se {s['se']:.4f}  z {s['z']:+.2f}  n {s['n']}")
