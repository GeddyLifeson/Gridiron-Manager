import json, re, sys, collections
d = json.load(open(sys.argv[1]))
by = collections.defaultdict(dict)
def canon(t):
    for a,b in [("St. Louis Rams","Los Angeles Rams"),("San Diego Chargers","Los Angeles Chargers"),("Oakland Raiders","Las Vegas Raiders"),("Washington Redskins","Washington Commanders"),("Washington Football Team","Washington Commanders")]:
        t = t.replace(a,b)
    return t
for k, r in d.items():
    y, t = k.split("|"); by[canon(t)][int(y)] = r
def n(x): return re.sub(r"[^a-z]", "", x.lower().replace("jr","")) 
rows = []
for t, ys in sorted(by.items()):
    for y in range(2012, 2025):
        a, b = ys.get(y), ys.get(y+1)
        if not a or not b or not a["hc"] or not b["hc"]: continue
        retained = len(a["hc"]) == 1 and n(a["hc"][0]) == n(b["hc"][0])
        sa = [x for x in a["stc"] if "fired" not in x["note"].lower()] or a["stc"]
        fired_in = [x["name"] for x in a["stc"] if "fired" in x["note"].lower()]
        before = sa[-1]["name"] if sa else None
        after = b["stc"][0]["name"] if b["stc"] else None
        changed = before and after and n(before) != n(after)
        rows.append({"team": t, "offseason": f"{y}->{y+1}", "retained": retained, "hc": a["hc"][-1], "stc_before": before, "stc_after": after, "changed": bool(changed), "fired_in_season_y": fired_in})
json.dump(rows, open(sys.argv[2], "w"), indent=1)
R = [r for r in rows if r["retained"]]
print("team-offseasons", len(rows), "retained", len(R), "changed", sum(r["changed"] for r in R))
for r in R:
    if r["changed"]: print(r["offseason"], r["team"], "|", r["hc"], "|", r["stc_before"], "->", r["stc_after"], r["fired_in_season_y"] or "")
