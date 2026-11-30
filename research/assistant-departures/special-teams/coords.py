import re, os, json, sys, glob
KEYS = {"stc": ("special teams coordinator","special teams"), "oc": ("offensive coordinator",), "dc": ("defensive coordinator",)}
def person(txt):
    m = re.search(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", txt)
    return ((m.group(2) or m.group(1)) if m else re.split(r";|\(|''|<", txt)[0]).strip()
def hc_list(t):
    m = re.search(r"^\s*\|\s*coach\s*=(.*)$", t, re.M)
    if not m: return []
    return [person(p) for p in re.split(r"<br\s*/?>", m.group(1)) if p.strip()]
res = {}
for fn in sorted(glob.glob(sys.argv[1]+"/*.txt")):
    y, team = os.path.basename(fn)[:-4].split("_",1); team = team.replace("_"," ")
    t = open(fn, encoding="utf-8").read()
    t2 = re.sub(r"<ref[^>]*/>|<ref.*?</ref>", "", t, flags=re.S)
    rec = {"hc": hc_list(t2)}
    for k, pats in KEYS.items():
        rec[k] = []
        for line in t2.split("\n"):
            line = re.sub(r"\[\[(special teams coordinator|offensive coordinator|defensive coordinator)\]\]", r"\1", line, flags=re.I)
            m = re.match(r"^\*\s*([^–—\[]+?)\s*(?:[–—]|\s-)\s*(.*)$", line)
            if not m: continue
            role = m.group(1).strip().lower()
            parts = [p.strip() for p in re.split(r"/| and ", role)]
            parts = [re.sub(r"^interim\s+", "", p) for p in parts]
            if any(p in pats for p in parts):
                rest = m.group(2)
                rec[k].append({"role": m.group(1).strip(), "name": person(rest), "note": " ".join(re.findall(r"''([^']+)''", rest))})
    for k in KEYS:
        co = [x for x in rec[k] if "coordinator" in x["role"].lower()]
        rec[k+"_all"] = rec[k]; rec[k] = co if co else rec[k][:1]
    res[f"{y}|{team}"] = rec
json.dump(res, open(sys.argv[2], "w"), indent=0)
