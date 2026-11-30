import csv, gzip, sys, collections, urllib.request, os, json
out = {}
for y in range(int(sys.argv[1]), int(sys.argv[2])+1):
    fn = f"pbp/pbp_{y}.csv.gz"
    if not os.path.exists(fn):
        urllib.request.urlretrieve(f"https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{y}.csv.gz", fn)
    s = collections.defaultdict(float); g = collections.defaultdict(set)
    with gzip.open(fn, "rt", newline="") as f:
        for r in csv.DictReader(f):
            if r["season_type"] != "REG": continue
            if r["play_type"] not in ("kickoff", "punt", "field_goal", "extra_point"): continue
            if not r["epa"] or not r["posteam"] or not r["defteam"]: continue
            e = float(r["epa"]); s[r["posteam"]] += e; s[r["defteam"]] -= e
            g[r["posteam"]].add(r["game_id"]); g[r["defteam"]].add(r["game_id"])
    out[y] = {t: round(v / len(g[t]), 4) for t, v in s.items()}
    os.remove(fn); print(y, len(out[y]), flush=True)
json.dump(out, open("st_epa.json", "w"))
