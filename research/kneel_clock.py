#!/usr/bin/env python3
"""Kneel-down clock measurements (feeds teaching.kneelPlaySeconds and teaching.snapMarginSeconds).

Run with `python3 -I research/kneel_clock.py <command> ...` (scratch dir holds downloads, never the repo).

Commands
  nflverse  <scratch>                 download nflverse play-by-play 2022-2024 (REG+POST) and measure
  espn      <scratch> [n_games]       sample games from nflverse, fetch ESPN play-by-play for the same games, measure,
                                      and compare sequence by sequence with nflverse
  college   <scratch> [pyarrow_dir]   FBS 2022-2024 from the sportsdataverse espn_cfb_pbp release (cfbfastR-style ESPN data)

Two measures (all clocks are whole seconds remaining in the quarter, as printed at the snap):
  M1 kneel duration d: a kneel is followed (rows in order) by one or more timeout rows and then the next snap in the same
     quarter. The clock stops at the dead ball and stays stopped through the timeout, so d = clock(kneel snap) - clock(next snap).
  M2 gap g: a kneel is followed immediately by another kneel (no timeout, penalty or other row between, same quarter, not
     across the two-minute warning). g = clock(kneel 1 snap) - clock(kneel 2 snap) = d + run-off while the play clock counts down.
     Play clock left at the snap m = 40 - (g - d), with d taken from M1 (median).
"""
import sys, os, json, gzip, io, csv, statistics, urllib.request, urllib.parse, time, random, collections

PLAY_CLOCK = 40  # s, NFL rule 4-6 (cross-checked in the report); FBS also 40 s after a play that leaves the clock running
UA = {'User-Agent': 'kneel-clock-research/1.0'}


def get(url, tries=4):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return r.read()
        except Exception as e:  # noqa
            if k == tries - 1:
                raise
            time.sleep(2 * (k + 1))


def mmss(s):
    s = str(s).strip()
    if not s or s == 'nan':
        return None
    m, _, sec = s.partition(':')
    try:
        return int(m or 0) * 60 + int(sec)
    except ValueError:
        return None


def iso(x):
    if not x or x == 'NA':
        return None
    import datetime
    try:
        return datetime.datetime.strptime(x.replace('Z', '+0000'), '%Y-%m-%dT%H:%M:%S.%f%z').timestamp() if '.' in x else \
            datetime.datetime.strptime(x.replace('Z', '+0000'), '%Y-%m-%dT%H:%M:%S%z').timestamp()
    except ValueError:
        return None


# normalised play: dict(game, qtr, clock, kind, text); kind in kneel | timeout | end | other
def sequences(plays):
    """plays: ordered list for one game. Returns (m1 list of dict, m2 list of dict)."""
    m1, m2 = [], []
    n = len(plays)
    for i, p in enumerate(plays):
        if p['kind'] != 'kneel' or p['clock'] is None:
            continue
        # M2: next row is a kneel
        if i + 1 < n:
            q = plays[i + 1]
            if q['kind'] == 'kneel' and q['qtr'] == p['qtr'] and q['clock'] is not None and q['clock'] < p['clock']:
                across_2mw = p['qtr'] in (2, 4) and p['clock'] > 120 >= q['clock']
                if not across_2mw:
                    # binding: K2 is itself followed by a further snap in the quarter, so the offense gained by using the whole
                    # play clock. A last kneel before the game clock runs out can be snapped at any time (no incentive to wait).
                    j2 = i + 2
                    while j2 < n and plays[j2]['kind'] == 'timeout':
                        j2 += 1
                    binding = j2 < n and plays[j2]['kind'] in ('kneel', 'other') and plays[j2]['qtr'] == p['qtr']
                    row = dict(game=p['game'], qtr=p['qtr'], clock1=p['clock'], clock2=q['clock'], gap=p['clock'] - q['clock'], binding=binding)
                    if p.get('wall_end') is not None and q.get('wall_snap') is not None:
                        row['wall_end_to_snap'] = q['wall_snap'] - p['wall_end']
                    if p.get('wall_snap') is not None and q.get('wall_snap') is not None:
                        row['wall_snap_to_snap'] = q['wall_snap'] - p['wall_snap']
                    m2.append(row)
        # M1: timeout row(s) then next snap
        j = i + 1
        tos = []
        while j < n and plays[j]['kind'] == 'timeout':
            tos.append(plays[j]); j += 1
        if tos and j < n and plays[j]['kind'] in ('kneel', 'other') and plays[j]['qtr'] == p['qtr'] and plays[j]['clock'] is not None:
            s = plays[j]
            across_2mw = p['qtr'] in (2, 4) and p['clock'] > 120 >= s['clock']
            if s['clock'] <= p['clock'] and not across_2mw:
                m1.append(dict(game=p['game'], qtr=p['qtr'], clock=p['clock'], next_clock=s['clock'], d=p['clock'] - s['clock'],
                               to_clock=tos[0]['clock'], to_agrees=(tos[0]['clock'] == s['clock'])))
    return m1, m2


def pct(xs, q):
    xs = sorted(xs)
    if not xs:
        return None
    k = (len(xs) - 1) * q
    f = int(k); c = min(f + 1, len(xs) - 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)


def summ(xs):
    if not xs:
        return dict(n=0)
    return dict(n=len(xs), median=pct(xs, .5), mean=round(statistics.fmean(xs), 3), p25=pct(xs, .25), p75=pct(xs, .75),
                min=min(xs), max=max(xs), sd=round(statistics.pstdev(xs), 3))


D_CAP = 10  # M1 values above this are timeouts called after the clock had run (histogram has a clear gap between 8 and 14)


def wall_kneel_durations(plays):
    out = []
    for p in plays:
        if p['kind'] == 'kneel' and p.get('wall_snap') is not None and p.get('wall_end') is not None:
            x = p['wall_end'] - p['wall_snap']
            if 0 <= x <= 15:
                out.append(x)
    return out


def report(label, m1, m2, gap_cap=45, wall_d=None):
    out0 = {}
    if wall_d is not None:
        out0['W1_kneel_wall_seconds_snap_to_play_end'] = summ(wall_d)
    all_d = [r['d'] for r in m1]
    d = [x for x in all_d if x <= D_CAP]
    dmed = statistics.median(d) if d else None
    out = dict(label=label)
    out.update(out0)
    out['M1_all_followed_by_timeout'] = dict(n=len(all_d), n_over_cap=len(all_d) - len(d), cap=D_CAP, hist_all=dict(sorted(collections.Counter(all_d).items())))
    out['M1_kneel_duration_s'] = summ(d)
    out['M1_timeout_row_agrees_with_next_snap'] = (sum(r['to_agrees'] for r in m1), len(m1))
    for name, rows in (('all_consecutive', m2), ('binding', [r for r in m2 if r['binding']])):
        gaps = [r['gap'] for r in rows]
        out['M2_%s_gap_s' % name] = summ(gaps)
        out['M2_%s_gap_hist' % name] = dict(sorted(collections.Counter(gaps).items()))
        if name == 'binding':
            # a gap above 45 s cannot occur with the clock running and no stoppage (40 s play clock + a short kneel): the feed is
            # missing a stoppage row or has a bad timestamp. Reported beside the raw figure; only matters for ESPN college data.
            ok = [x for x in gaps if x <= gap_cap]
            out['M2_binding_gap_le_%d_s' % gap_cap] = summ(ok)
            out['M2_binding_dropped_over_cap'] = len(gaps) - len(ok)
            if dmed is not None and gaps:
                out['M2_binding_runoff_after_kneel_s_(gap-median d)'] = summ([g - dmed for g in gaps])
                out['M2_binding_snap_margin_s_(40-(gap-median d), median d=%s)' % dmed] = summ([PLAY_CLOCK - (g - dmed) for g in gaps])
            w = [r['wall_end_to_snap'] for r in rows if 'wall_end_to_snap' in r and 0 <= r['wall_end_to_snap'] <= 60]
            if w:
                out['W2_binding_wall_seconds_play_end_to_next_snap'] = summ(w)
                out['W2_binding_snap_margin_s_(40-wall)'] = summ([PLAY_CLOCK - x for x in w])
            ws = [r['wall_snap_to_snap'] for r in rows if 'wall_snap_to_snap' in r]
            if ws:
                out['W3_binding_wall_seconds_snap_to_snap'] = summ(ws)
    return out


# ---------------------------------------------------------------- nflverse
def load_nflverse(scratch, years=(2022, 2023, 2024)):
    games = collections.OrderedDict()
    meta = {}
    for y in years:
        path = os.path.join(scratch, 'pbp_%d.csv.gz' % y)
        if not os.path.exists(path):
            url = 'https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_%d.csv.gz' % y
            with open(path, 'wb') as f:
                f.write(get(url))
        with gzip.open(path, 'rt', encoding='utf-8', newline='') as f:
            for r in csv.DictReader(f):
                g = r['game_id']
                if r['season_type'] not in ('REG', 'POST'):
                    continue
                meta[g] = dict(season=y, home=r['home_team'], away=r['away_team'], gameday=r['game_date'], season_type=r['season_type'])
                qtr = int(float(r['qtr'])) if r['qtr'] not in ('', 'NA') else None
                clock = mmss(r['time'])
                pt = r['play_type']
                if r['qb_kneel'] in ('1', '1.0') and pt == 'qb_kneel':
                    kind = 'kneel'
                elif pt == 'no_play' and r['timeout'] in ('1', '1.0'):
                    kind = 'timeout'
                elif r['desc'].startswith('END ') or r['desc'].startswith('GAME') or pt in ('', 'NA') and not r['desc'].strip():
                    kind = 'end'
                elif pt in ('', 'NA'):
                    kind = 'end'  # period markers, two-minute warning rows, etc.: no snap
                else:
                    kind = 'other'
                games.setdefault(g, []).append(dict(game=g, qtr=qtr, clock=clock, kind=kind, text=r['desc'],
                                                    wall_snap=iso(r['time_of_day']), wall_end=iso(r['end_clock_time'])))
    return games, meta


def nflverse_cmd(scratch):
    games, meta = load_nflverse(scratch)
    allm1, allm2 = [], []
    byseason = collections.defaultdict(lambda: ([], []))
    for g, pl in games.items():
        a, b = sequences(pl)
        allm1 += a; allm2 += b
        byseason[meta[g]['season']][0].extend(a); byseason[meta[g]['season']][1].extend(b)
    res = dict(source='nflverse', games=len(games), kneels=sum(1 for pl in games.values() for p in pl if p['kind'] == 'kneel'))
    wd = [x for pl in games.values() for x in wall_kneel_durations(pl)]
    res['all'] = report('nflverse REG+POST 2022-2024', allm1, allm2, wall_d=wd)
    for y, (a, b) in sorted(byseason.items()):
        res[str(y)] = report('nflverse %d' % y, a, b, wall_d=[x for g, pl in games.items() if meta[g]['season'] == y for x in wall_kneel_durations(pl)])
    # quarter split
    for q in (2, 4):
        res['q%d' % q] = report('nflverse Q%d' % q, [r for r in allm1 if r['qtr'] == q], [r for r in allm2 if r['qtr'] == q])
    print(json.dumps(res, indent=1, default=str))
    return games, meta, allm1, allm2


# ---------------------------------------------------------------- ESPN
ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/%s'
ABBR = {'WAS': 'WSH', 'LA': 'LAR', 'LAR': 'LAR', 'JAC': 'JAX'}


def cached(path, url):
    if os.path.exists(path):
        with open(path, 'rb') as f:
            return json.loads(f.read())
    raw = get(url)
    with open(path, 'wb') as f:
        f.write(raw)
    return json.loads(raw)


def espn_plays(j, gid, text_kneel=('kneels',)):
    pl = []
    for dr in (j.get('drives') or {}).get('previous', []) + ([(j['drives']['current'])] if (j.get('drives') or {}).get('current') else []):
        for p in dr.get('plays', []):
            pl.append(p)
    pl.sort(key=lambda p: int(p.get('sequenceNumber') or 0))
    out = []
    for p in pl:
        t = (p.get('text') or '')
        ty = ((p.get('type') or {}).get('text') or '')
        clock = mmss((p.get('clock') or {}).get('displayValue'))
        qtr = (p.get('period') or {}).get('number')
        if 'kneels' in t and ty in ('Rush', 'Rushing Touchdown', 'Fumble Recovery (Own)', 'Fumble Recovery (Opponent)'):
            kind = 'kneel'
        elif ty == 'Timeout' or t.lower().startswith('timeout'):
            kind = 'timeout'
        elif ty in ('End Period', 'End of Half', 'End of Game', 'End of Regulation', 'Two-minute warning', 'Two Minute Warning', 'Coin Toss') or t.upper().startswith('END '):
            kind = 'end'
        else:
            kind = 'other'
        w = p.get('wallclock')
        out.append(dict(game=gid, qtr=qtr, clock=clock, kind=kind, text=t, wall_snap=iso(w) if w else None, wall_end=None))
    return out


def espn_cmd(scratch, n_games=140, seed=20261129):
    games, meta, _, _ = nflverse_cmd_quiet(scratch)
    # candidate games: those with at least one measurable sequence in nflverse
    cand = []
    for g, pl in games.items():
        a, b = sequences(pl)
        if a or b:
            cand.append(g)
    rnd = random.Random(seed)
    rnd.shuffle(cand)
    sample = []
    sb = {}
    ed = os.path.join(scratch, 'espn'); os.makedirs(ed, exist_ok=True)
    for g in cand:
        if len(sample) >= n_games:
            break
        day = meta[g]['gameday'].replace('-', '')
        key = day
        if key not in sb:
            sb[key] = cached(os.path.join(ed, 'sb_%s.json' % day), ESPN % 'nfl/scoreboard?dates=' + day + '&limit=100')
        hit = None
        for e in sb[key].get('events', []):
            cs = e['competitions'][0]['competitors']
            h = [c['team']['abbreviation'] for c in cs if c['homeAway'] == 'home'][0]
            a_ = [c['team']['abbreviation'] for c in cs if c['homeAway'] == 'away'][0]
            if h == ABBR.get(meta[g]['home'], meta[g]['home']) and a_ == ABBR.get(meta[g]['away'], meta[g]['away']):
                hit = e['id']
        if hit:
            sample.append((g, hit))
    espn_games = {}
    for g, eid in sample:
        j = cached(os.path.join(ed, 'ev_%s.json' % eid), ESPN % 'nfl/summary?event=' + eid)
        espn_games[g] = espn_plays(j, g)
    e1, e2, n1, n2 = [], [], [], []
    pairs1 = pairs2 = 0
    agree1 = agree2 = 0
    for g, pl in espn_games.items():
        a, b = sequences(pl); e1 += a; e2 += b
        na, nb = sequences(games[g]); n1 += na; n2 += nb
        k1 = {(r['qtr'], r['clock']): r['d'] for r in na}
        for r in a:
            kk = (r['qtr'], r['clock'])
            if kk in k1:
                pairs1 += 1; agree1 += (k1[kk] == r['d'])
        k2 = {(r['qtr'], r['clock1']): r['gap'] for r in nb}
        for r in b:
            kk = (r['qtr'], r['clock1'])
            if kk in k2:
                pairs2 += 1; agree2 += (k2[kk] == r['gap'])
    res = dict(source='ESPN summary JSON', games_sampled=len(sample), games_requested=n_games,
               espn=report('ESPN sample', e1, e2), nflverse_same_games=report('nflverse, same games', n1, n2),
               matched_M1=(pairs1, agree1), matched_M2=(pairs2, agree2),
               espn_kneels=sum(1 for pl in espn_games.values() for p in pl if p['kind'] == 'kneel'),
               nflverse_kneels_same_games=sum(1 for g in espn_games for p in games[g] if p['kind'] == 'kneel'))
    print(json.dumps(res, indent=1, default=str))


# ---------------------------------------------------------------- college (FBS)
CFB_URL = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download/espn_cfb_pbp/play_by_play_%d.parquet'


def load_college(scratch, libdir, years=(2022, 2023, 2024)):
    """sportsdataverse/cfbfastR-style ESPN play-by-play (parquet). Needs pyarrow; pass its install dir as libdir."""
    if libdir:
        sys.path.insert(0, libdir)
    import pyarrow.parquet as pq
    cols = ['game_id', 'sequenceNumber', 'period.number', 'clock.displayValue', 'type.text', 'text', 'kneel_down', 'seasonType', 'season']
    games, meta = collections.OrderedDict(), {}
    stats = collections.Counter()
    for y in years:
        path = os.path.join(scratch, 'cfb_p%d.parquet' % y)
        if not os.path.exists(path):
            with open(path, 'wb') as f:
                f.write(get(CFB_URL % y))
        t = pq.read_table(path, columns=cols).to_pylist()
        t.sort(key=lambda r: (str(r['game_id']), float(r['sequenceNumber'] or 0)))
        for r in t:
            g = str(r['game_id'])
            meta[g] = dict(season=y)
            ty = r['type.text'] or ''
            txt = r['text'] or ''
            if r['kneel_down'] in (1, True, 1.0):
                kind = 'kneel'
            elif ty == 'Timeout':
                kind = 'timeout'
            elif ty in ('End Period', 'End of Half', 'End of Game', 'End of Regulation', 'Coin Toss', 'Official Timeout') or txt.upper().startswith('END '):
                kind = 'end'
            else:
                kind = 'other'
            games.setdefault(g, []).append(dict(game=g, qtr=r['period.number'], clock=mmss(r['clock.displayValue']), kind=kind, text=txt))
    return games, meta


def college_cmd(scratch, libdir=None):
    games, meta = load_college(scratch, libdir)
    allm1, allm2 = [], []
    by = collections.defaultdict(lambda: ([], []))
    equal_clock_pairs = 0
    kn = 0
    for g, pl in games.items():
        a, b = sequences(pl)
        allm1 += a; allm2 += b
        by[meta[g]['season']][0].extend(a); by[meta[g]['season']][1].extend(b)
        for i, p in enumerate(pl):
            if p['kind'] == 'kneel':
                kn += 1
                if i + 1 < len(pl) and pl[i + 1]['kind'] == 'kneel' and pl[i + 1]['clock'] == p['clock']:
                    equal_clock_pairs += 1
    res = dict(source='sportsdataverse espn_cfb_pbp (ESPN feed), FBS+FCS games the file holds', games=len(games), kneels=kn,
               kneel_pairs_with_identical_clock_dropped=equal_clock_pairs)
    res['all'] = report('college 2022-2024', allm1, allm2)
    for y, (a, b) in sorted(by.items()):
        res[str(y)] = report('college %d' % y, a, b)
    print(json.dumps(res, indent=1, default=str))


def nflverse_cmd_quiet(scratch):
    games, meta = load_nflverse(scratch)
    return games, meta, None, None


if __name__ == '__main__':
    cmd = sys.argv[1]
    sc = sys.argv[2]
    if cmd == 'nflverse':
        nflverse_cmd(sc)
    elif cmd == 'espn':
        espn_cmd(sc, int(sys.argv[3]) if len(sys.argv) > 3 else 140)
    elif cmd == 'college':
        college_cmd(sc, sys.argv[3] if len(sys.argv) > 3 else None)
    else:
        sys.exit(__doc__)
