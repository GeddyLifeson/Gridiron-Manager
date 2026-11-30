# NFL club injury burden from nflverse public data (regular season 2021-2024): the real targets the world's
# injury soak (scripts/soak/injury-spread.ts) is read against. Lineage: NFL weekly injury reports and roster
# statuses, so one data lineage (1 of 3 on its own); RotoWire/PFR and SIS man-games tables are the cross-checks.
#   python3 -I scripts/research/nflverse-injury-burden.py [DATA_DIR]
# DATA_DIR holds injuries_YYYY.csv and roster_weekly_YYYY.csv from
#   https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_YYYY.csv
#   https://github.com/nflverse/nflverse-data/releases/download/weekly_rosters/roster_weekly_YYYY.csv
# A player-week is "out" when he is on injured reserve (status RES, R01 or R48) or listed Out or Doubtful.
# An episode is a run of out weeks; a gap of up to one week (a bye) does not split it.
import collections, csv, datetime, json, statistics as st, sys

D = (sys.argv[1] if len(sys.argv) > 1 else '/tmp/claude-0/nv').rstrip('/') + '/'
YEARS = (2021, 2022, 2023, 2024)
REGION = [('acl', 'knee'), ('mcl', 'knee'), ('knee', 'knee'), ('ankle', 'ankle'), ('hamstring', 'hamstring'), ('concussion', 'concussion'),
          ('head', 'concussion'), ('pectoral', 'shoulder'), ('collarbone', 'shoulder'), ('clavicle', 'shoulder'), ('shoulder', 'shoulder'),
          ('heel', 'foot'), ('foot', 'foot'), ('groin', 'groin'), ('achilles', 'calf'), ('fibula', 'calf'), ('tibia', 'calf'), ('shin', 'calf'),
          ('calf', 'calf'), ('leg', 'calf'), ('back', 'back'), ('stinger', 'neck'), ('jaw', 'neck'), ('face', 'neck'), ('eye', 'neck'),
          ('neck', 'neck'), ('thigh', 'quadriceps'), ('quadricep', 'quadriceps'), ('hip', 'hip'), ('chest', 'ribs'), ('abdom', 'ribs'),
          ('oblique', 'ribs'), ('rib', 'ribs'), ('forearm', 'elbow'), ('bicep', 'elbow'), ('tricep', 'elbow'), ('arm', 'elbow'), ('elbow', 'elbow'),
          ('finger', 'hand'), ('thumb', 'hand'), ('wrist', 'hand'), ('hand', 'hand'), ('toe', 'toe'), ('illness', 'illness')]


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


res = {'years': {}}
episodes, age_expo, age_ep = [], collections.Counter(), collections.Counter()
per_team = {}
for y in YEARS:
    out = collections.defaultdict(set)  # player -> out weeks
    team_week = collections.defaultdict(set)  # (team, week) -> out players
    why, status, birth, ages = {}, collections.defaultdict(dict), {}, collections.defaultdict(list)
    for r in csv.DictReader(open(D + f'roster_weekly_{y}.csv')):
        if r['game_type'] != 'REG': continue
        w, p = int(r['week']), r['gsis_id']
        ir = r['status'] == 'RES' and r['status_description_abbr'] in ('R01', 'R48')
        if ir: out[p].add(w); team_week[(r['team'], w)].add(p)
        status[p][w] = 'ir' if ir else ('act' if r['status'] == 'ACT' else 'other')
        if r['birth_date']:
            birth[p] = datetime.date.fromisoformat(r['birth_date'])
            if r['status'] == 'ACT' and w == 1: ages[r['team']].append((datetime.date(y, 9, 1) - birth[p]).days / 365.25)
    for r in csv.DictReader(open(D + f'injuries_{y}.csv')):
        if r['game_type'] != 'REG' or r['report_status'] not in ('Out', 'Doubtful'): continue
        w, p = int(r['week']), r['gsis_id']
        out[p].add(w); team_week[(r['team'], w)].add(p); why[(p, w)] = r['report_primary_injury']
    lost = collections.Counter()
    for (t, _), s in team_week.items(): lost[t] += len(s)
    per_team[y] = lost
    v = [lost[t] for t in sorted(lost)]
    T = sorted(lost)
    res['years'][y] = {'teams': len(v), 'meanGamesLost': round(st.mean(v), 1), 'sd': round(st.stdev(v), 1), 'cv': round(st.stdev(v) / st.mean(v), 3),
                       'min': min(v), 'max': max(v), 'rAgeLost': round(st.correlation([st.mean(ages[t]) for t in T], v), 3)}
    for p, ws in out.items():
        for run in runs(ws):
            reg = region(next((why[(p, w)] for w in run if (p, w) in why), ''))
            episodes.append({'start': run[0], 'end': run[-1], 'weeks': run[-1] - run[0] + 1, 'region': reg})
    # Age: new episodes per 100 active player-weeks, by age at 1 September.
    for p, ws in status.items():
        if p not in birth: continue
        a = min(max(int((datetime.date(y, 9, 1) - birth[p]).days / 365.25), 22), 34)
        o = out.get(p, set())
        for w in sorted(ws):
            if ws[w] == 'act' and w not in o: age_expo[a] += 1
            if w in o and (w - 1) not in o and (w - 2) not in o: age_ep[a] += 1

ys = sorted(per_team)
res['yearToYearR'] = {f'{a}-{b}': round(st.correlation([per_team[a][t] for t in sorted(per_team[a])], [per_team[b][t] for t in sorted(per_team[a])]), 3) for a, b in zip(ys, ys[1:])}
n_ts = 32 * len(YEARS)
ins = [e for e in episodes if e['start'] > 1]
d = [e['weeks'] for e in ins]
hist = collections.Counter(min(x, 10) for x in d)
res['episodes'] = {'perTeamSeason': round(len(episodes) / n_ts, 1), 'inSeasonStartsPerTeamSeason': round(len(ins) / n_ts, 1),
                   'inSeasonPerTeamGame': round(len(ins) / n_ts / 16, 2), 'inSeasonMeanWeeks': round(st.mean(d), 2), 'inSeasonCv': round(st.stdev(d) / st.mean(d), 2),
                   'inSeasonDistPct': {k: round(100 * hist[k] / len(d), 1) for k in sorted(hist)}}
early = [e for e in episodes if 2 <= e['start'] <= 8]
n = collections.Counter(e['region'] for e in early)
lg = collections.Counter(e['region'] for e in early if e['weeks'] >= 10)
listed = sum(n[r] for r in n if r != 'all_other')
share_all = sum(lg.values()) / len(early)
share_listed = sum(lg[r] for r in lg if r != 'all_other') / listed
res['long10'] = {'episodesStartWeeks2to8': len(early), 'shareAll': round(share_all, 3), 'shareListed': round(share_listed, 4), 'scale': round(share_all / share_listed, 4),
                 'byRegion': {r: {'n': n[r], 'share': round(lg[r] / n[r], 3), 'scaled': round(lg[r] / n[r] * share_all / share_listed, 3)} for r, _ in n.most_common()}}
e24 = [e for e in episodes if 2 <= e['start'] <= 4 and e['weeks'] >= 10]
res['long10']['ranToSeasonEndShare_start2to4'] = round(sum(e['end'] >= 18 for e in e24) / len(e24), 3)
res['age'] = {a: {'exposure': age_expo[a], 'episodesPer100': round(100 * age_ep[a] / age_expo[a], 2)} for a in sorted(age_expo)}
print(json.dumps(res, indent=1))
