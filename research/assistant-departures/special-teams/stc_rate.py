import json, csv, re, collections
tr = json.load(open('transitions.json')); epa = json.load(open('st_epa.json'))
cls = {}
for f in ('out_stc_A.csv','out_stc_B.csv'):
    for r in csv.DictReader(open(f)): cls[r['id']] = r
ev = {}
for f in ('stc_events_A.csv','stc_events_B.csv'):
    for r in csv.DictReader(open(f)): ev[(r['team'], r['offseason'])] = r['id']
IN_SEASON = {'S06','S19','S28','S53','S54'}   # dated during the season (see out_stc_*.csv)
FALSE = {'S07','S29','S32','S34'}             # still on staff, or a 2025 in-season exit
AB = {"Arizona Cardinals":"ARI","Atlanta Falcons":"ATL","Baltimore Ravens":"BAL","Buffalo Bills":"BUF","Carolina Panthers":"CAR","Chicago Bears":"CHI","Cincinnati Bengals":"CIN","Cleveland Browns":"CLE","Dallas Cowboys":"DAL","Denver Broncos":"DEN","Detroit Lions":"DET","Green Bay Packers":"GB","Houston Texans":"HOU","Indianapolis Colts":"IND","Jacksonville Jaguars":"JAX","Kansas City Chiefs":"KC","Miami Dolphins":"MIA","Minnesota Vikings":"MIN","New England Patriots":"NE","New Orleans Saints":"NO","New York Giants":"NYG","New York Jets":"NYJ","Philadelphia Eagles":"PHI","Pittsburgh Steelers":"PIT","San Francisco 49ers":"SF","Seattle Seahawks":"SEA","Tampa Bay Buccaneers":"TB","Tennessee Titans":"TEN","Los Angeles Rams":"LA","Los Angeles Chargers":"LAC","Las Vegas Raiders":"LV","Washington Commanders":"WAS"}
def ab(t,y):
    a = AB[t]
    if a=="LA" and y<2016: return "STL" if "STL" in epa[str(y)] else "LA"
    if a=="LAC" and y<2017: return "SD" if "SD" in epa[str(y)] else "LAC"
    if a=="LV" and y<2020: return "OAK" if "OAK" in epa[str(y)] else "LV"
    return a
# records
rec = collections.defaultdict(lambda: [0,0])
for g in csv.DictReader(open('games.csv')):
    if g['game_type']!='REG' or not g['home_score']: continue
    y=g['season']; hs,as_=int(g['home_score']),int(g['away_score'])
    for t,w in ((g['home_team'],hs>as_),(g['away_team'],as_>hs)):
        rec[(y,t)][0]+=w; rec[(y,t)][1]+=1
rows=[]
for r in tr:
    if not r['retained']: continue
    y=int(r['offseason'][:4]); i=ev.get((r['team'],r['offseason']))
    st = cls[i]['status'] if i else 'stayed'
    if i in FALSE: st='stayed'
    if i in IN_SEASON: st='fired_in_season'
    a=ab(r['team'],y); a0=ab(r['team'],y-1)
    e=epa[str(y)].get(a); e0=epa.get(str(y-1),{}).get(a0)
    w,gp=rec.get((str(y),a),(None,None))
    rows.append(dict(team=r['team'],offseason=r['offseason'],id=i or '',status=st,st_epa=e,st_epa_prev=e0,wins=w,games=gp))
with open('stc_rows.csv','w',newline='') as f:
    w=csv.DictWriter(f,fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
N=len(rows); c=collections.Counter(r['status'] for r in rows)
print("retained team-offseasons",N, dict(c))
fo=c['fired_not_retained']; print("offseason fired %d/%d=%.3f  +in-season %.3f  +unclear %.3f"%(fo,N,fo/N,(fo+c['fired_in_season'])/N,(fo+c['separation_unclear'])/N))
old=[r for r in rows if int(r['offseason'][:4])<=2021]; fo2=sum(r['status']=='fired_not_retained' for r in old)
print("2012-2021 only: %d/%d=%.3f"%(fo2,len(old),fo2/len(old)))
# ST unit: below mean (0) and worse than last season
def grp(pred):
    s=[r for r in rows if r['st_epa'] is not None and r['st_epa_prev'] is not None and pred(r)]
    f=sum(r['status']=='fired_not_retained' for r in s); return f,len(s)
bw=lambda r: r['st_epa']<0 and r['st_epa']<r['st_epa_prev']
print("below&worse fired %d/%d"%grp(bw), " other fired %d/%d"%grp(lambda r: not bw(r)))
print("below mean fired %d/%d"%grp(lambda r:r['st_epa']<0), " above fired %d/%d"%grp(lambda r:r['st_epa']>=0))
los=lambda r: r['wins'] is not None and r['wins']<r['games']/2
print("losing fired %d/%d"%grp(los), " not losing fired %d/%d"%grp(lambda r: not los(r)))
fired=[r for r in rows if r['status']=='fired_not_retained']
print("fired with ST below mean:",sum(r['st_epa']<0 for r in fired),"of",len(fired),"; worse than last:",sum(r['st_epa']<r['st_epa_prev'] for r in fired if r['st_epa_prev'] is not None))
# by rank
import bisect
for r in fired: 
    ys=sorted(epa[r['offseason'][:4]].values()); r['rank']=32-bisect.bisect_left(ys,r['st_epa'])
print(sorted(r['rank'] for r in fired))
