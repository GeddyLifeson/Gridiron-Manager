import urllib.request, urllib.parse, time, os, sys
def names(y):
    T = ["Arizona Cardinals","Atlanta Falcons","Baltimore Ravens","Buffalo Bills","Carolina Panthers","Chicago Bears",
    "Cincinnati Bengals","Cleveland Browns","Dallas Cowboys","Denver Broncos","Detroit Lions","Green Bay Packers",
    "Houston Texans","Indianapolis Colts","Jacksonville Jaguars","Kansas City Chiefs","Miami Dolphins","Minnesota Vikings",
    "New England Patriots","New Orleans Saints","New York Giants","New York Jets","Philadelphia Eagles","Pittsburgh Steelers",
    "San Francisco 49ers","Seattle Seahawks","Tampa Bay Buccaneers","Tennessee Titans"]
    T.append("Los Angeles Rams" if y>=2016 else "St. Louis Rams")
    T.append("Los Angeles Chargers" if y>=2017 else "San Diego Chargers")
    T.append("Las Vegas Raiders" if y>=2020 else "Oakland Raiders")
    T.append("Washington Commanders" if y>=2022 else ("Washington Football Team" if y>=2020 else "Washington Redskins"))
    return T
out = sys.argv[1]
for y in range(int(sys.argv[2]), int(sys.argv[3])+1):
    for t in names(y):
        fn = os.path.join(out, f"{y}_{t.replace(' ','_')}.txt")
        if os.path.exists(fn) and os.path.getsize(fn) > 1000: continue
        url = "https://en.wikipedia.org/w/index.php?title=" + urllib.parse.quote(f"{y} {t} season".replace(' ','_')) + "&action=raw"
        for a in range(4):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "research-script/1.0"})
                data = urllib.request.urlopen(req, timeout=30).read()
                open(fn,"wb").write(data); break
            except Exception as e:
                print("ERR", y, t, e, file=sys.stderr); time.sleep(3*(a+1))
        time.sleep(0.4)
