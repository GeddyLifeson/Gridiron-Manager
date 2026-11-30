# Camp-origin injuries, club persistence and age by injury region from nflverse public data (regular season
# 2021-2024). Companion to nflverse-injury-burden.py (same out definition, same episode rule, same regions).
#   python3 -I scripts/research/nflverse-camp-age.py [DATA_DIR]
# DATA_DIR as in nflverse-injury-burden.py (injuries_YYYY.csv, roster_weekly_YYYY.csv).
# Camp-origin episode: a run of out weeks that starts in week 1 (the player was hurt in camp, preseason or the
# late offseason). Reserve/PUP (R04) at week 1 is counted separately (football injury that kept him off the
# practice field from camp), not added to the out definition, so the targets stay comparable with part 1.
import collections, csv, datetime, json, math, statistics as st, sys, importlib.util, os

D = (sys.argv[1] if len(sys.argv) > 1 else '/tmp/claude-0/nv').rstrip('/') + '/'
YEARS = (2021, 2022, 2023, 2024)
REGION = [('acl', 'knee'), ('mcl', 'knee'), ('knee', 'knee'), ('ankle', 'ankle'), ('hamstring', 'hamstring'), ('concussion', 'concussion'),
          ('head', 'concussion'), ('pectoral', 'shoulder'), ('collarbone', 'shoulder'), ('clavicle', 'shoulder'), ('shoulder', 'shoulder'),
          ('heel', 'foot'), ('foot', 'foot'), ('groin', 'groin'), ('achilles', 'calf'), ('fibula', 'calf'), ('tibia', 'calf'), ('shin', 'calf'),
          ('calf', 'calf'), ('leg', 'calf'), ('back', 'back'), ('stinger', 'neck'), ('jaw', 'neck'), ('face', 'neck'), ('eye', 'neck'),
          ('neck', 'neck'), ('thigh', 'quadriceps'), ('quadricep', 'quadriceps'), ('hip', 'hip'), ('chest', 'ribs'), ('abdom', 'ribs'),
          ('oblique', 'ribs'), ('rib', 'ribs'), ('forearm', 'elbow'), ('bicep', 'elbow'), ('tricep', 'elbow'), ('arm', 'elbow'), ('elbow', 'elbow'),
          ('finger', 'hand'), ('thumb', 'hand'), ('wrist', 'hand'), ('hand', 'hand'), ('toe', 'toe'), ('illness', 'illness')]
BANDS = ((22, 24), (25, 27), (28, 30), (31, 40))


def region(text):
    t = (text or '').lower()
    return next((v for k, v in REGION if k in t), 'all_other')


def runs(weeks):
    ws = sorted(weeks)
    out = [[ws[0]]]
    for w in ws[1:]:
        if w - out[-1][-1] <= 2: out[-1].append(w)
        else: out.append([w])
    return out


def band(a):
    return next(f'{lo}-{hi}' if hi < 40 else f'{lo}+' for lo, hi in BANDS if lo <= a <= hi)


camp = []  # (year, team, weeks, region, age)
pup = collections.Counter()
camp_n, ins_n, lost_camp, lost_all = {}, {}, {}, {}
expo = collections.Counter()  # band -> active player-weeks
starts = collections.Counter()  # (band, region) -> in-season episode starts
for y in YEARS:
    out = collections.defaultdict(set)
    team_of = collections.defaultdict(dict)
    why, status, birth = {}, collections.defaultdict(dict), {}
    for r in csv.DictReader(open(D + f'roster_weekly_{y}.csv')):
        if r['game_type'] != 'REG': continue
        w, p = int(r['week']), r['gsis_id']
        ir = r['status'] == 'RES' and r['status_description_abbr'] in ('R01', 'R48')
        if ir: out[p].add(w)
        if w == 1 and r['status'] == 'RES' and r['status_description_abbr'] == 'R04': pup[(y, r['team'])] += 1
        team_of[p][w] = r['team']
        status[p][w] = 'act' if r['status'] == 'ACT' else ('ir' if ir else 'other')
        if r['birth_date']: birth[p] = datetime.date.fromisoformat(r['birth_date'])
    for r in csv.DictReader(open(D + f'injuries_{y}.csv')):
        if r['game_type'] != 'REG' or r['report_status'] not in ('Out', 'Doubtful'): continue
        w, p = int(r['week']), r['gsis_id']
        out[p].add(w); team_of[p].setdefault(w, r['team']); why[(p, w)] = r['report_primary_injury']
    cn, inn, lc, la = collections.Counter(), collections.Counter(), collections.Counter(), collections.Counter()
    for p, ws in out.items():
        age = (datetime.date(y, 9, 1) - birth[p]).days / 365.25 if p in birth else None
        for run in runs(ws):
            t = team_of[p].get(run[0])
            if t is None: continue
            reg = region(next((why[(p, w)] for w in run if (p, w) in why), ''))
            n_out = sum(1 for w in run if w in ws)
            la[t] += n_out
            if run[0] == 1:
                camp.append({'year': y, 'team': t, 'weeks': run[-1] - run[0] + 1, 'out': n_out, 'end': run[-1], 'region': reg, 'age': age})
                cn[t] += 1; lc[t] += n_out
            else:
                inn[t] += 1
                if age is not None: starts[(band(min(max(int(age), 22), 40)), reg)] += 1
    for p, ws in status.items():
        if p not in birth: continue
        b = band(min(max(int((datetime.date(y, 9, 1) - birth[p]).days / 365.25), 22), 40))
        o = out.get(p, set())
        for w in ws:
            if ws[w] == 'act' and w not in o: expo[b] += 1
    T = sorted(set(cn) | set(inn))
    camp_n[y] = {t: cn[t] for t in T}; ins_n[y] = {t: inn[t] for t in T}; lost_camp[y] = {t: lc[t] for t in T}; lost_all[y] = {t: la[t] for t in T}


def r(a, b):
    return round(st.correlation(a, b), 3)


res = {}
n_ts = sum(len(camp_n[y]) for y in YEARS)
per = [camp_n[y][t] for y in YEARS for t in camp_n[y]]
lc = [lost_camp[y][t] for y in YEARS for t in lost_camp[y]]
wk = [e['weeks'] for e in camp]
hist = collections.Counter(min(x, 18) for x in wk)
regs = collections.Counter(e['region'] for e in camp)
res['camp'] = {
    'episodesPerClub': round(len(camp) / n_ts, 2), 'clubSd': round(st.stdev(per), 2), 'clubVarOverMean': round(st.variance(per) / st.mean(per), 2),
    'gamesLostPerClub': round(st.mean(lc), 1), 'gamesLostCv': round(st.stdev(lc) / st.mean(lc), 3),
    'meanWeeks': round(st.mean(wk), 2), 'medianWeeks': st.median(wk),
    'weeksDistPct': {k: round(100 * hist[k] / len(wk), 1) for k in sorted(hist)},
    'ranToSeasonEndPct': round(100 * sum(e['end'] >= 17 for e in camp) / len(camp), 1),
    'regionPct': {k: round(100 * v / len(camp), 1) for k, v in regs.most_common()},
    'meanWeeksByRegion': {k: round(st.mean([e['weeks'] for e in camp if e['region'] == k]), 1) for k, _ in regs.most_common()},
    'pupAtWeek1PerClub': round(sum(pup.values()) / n_ts, 2),
}
ys = list(YEARS)
res['persistence'] = {
    'campCountR': {f'{a}-{b}': r([camp_n[a][t] for t in sorted(camp_n[a])], [camp_n[b][t] for t in sorted(camp_n[a])]) for a, b in zip(ys, ys[1:])},
    'inSeasonStartsR': {f'{a}-{b}': r([ins_n[a][t] for t in sorted(ins_n[a])], [ins_n[b][t] for t in sorted(ins_n[a])]) for a, b in zip(ys, ys[1:])},
    'campVsInSeasonSameYearR': {y: r([camp_n[y][t] for t in sorted(camp_n[y])], [ins_n[y][t] for t in sorted(camp_n[y])]) for y in ys},
    'inSeasonStartsCv': {y: round(st.stdev(list(ins_n[y].values())) / st.mean(list(ins_n[y].values())), 3) for y in ys},
    'inSeasonStartsVarOverMean': {y: round(st.variance(list(ins_n[y].values())) / st.mean(list(ins_n[y].values())), 2) for y in ys},
}
# Age by region: in-season episode starts per 100 active player-weeks, and the rate ratio of each band to the
# all-band rate for that region, with a 95% interval from the Poisson count (log scale, 1/sqrt(n)).
tot_expo = sum(expo.values())
age = {}
for reg in sorted({k[1] for k in starts}, key=lambda g: -sum(starts[(b, g)] for b in expo)):
    n_all = sum(starts[(b, reg)] for b in expo)
    if n_all < 60: continue
    base = n_all / tot_expo
    row = {'n': n_all}
    for b in [band(lo) for lo, _ in BANDS]:
        n = starts[(b, reg)]
        rr = (n / expo[b]) / base if n else 0
        se = 1 / math.sqrt(n) if n else float('inf')
        row[b] = {'n': n, 'per100': round(100 * n / expo[b], 3), 'rr': round(rr, 2), 'lo': round(rr * math.exp(-1.96 * se), 2), 'hi': round(rr * math.exp(1.96 * se), 2)}
    age[reg] = row
res['ageByRegion'] = {'exposureByBand': dict(expo), 'regions': age}
print(json.dumps(res, indent=1))
