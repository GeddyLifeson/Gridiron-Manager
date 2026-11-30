# Coordinator firings against unit results (F-assistant-review-0016). Input: nflverse games.csv
# (https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv, read 2026-11-29).
# Usage: python3 coordinator_units.py games.csv
import csv, collections, sys
rows=[r for r in csv.DictReader(open(sys.argv[1] if len(sys.argv)>1 else 'games.csv')) if r['game_type']=='REG' and r['home_score']!='']
pf=collections.defaultdict(lambda:[0,0,0])
for r in rows:
    s=int(r['season']);h,a=r['home_team'],r['away_team'];hs,as_=int(r['home_score']),int(r['away_score'])
    for t,f,ag in ((h,hs,as_),(a,as_,hs)):
        x=pf[(s,t)];x[0]+=f;x[1]+=ag;x[2]+=1
def season(s):
    d={t:(v[0]/v[2],v[1]/v[2]) for (ss,t),v in pf.items() if ss==s}
    return d
for s,team,side in [(2024,'ATL','D'),(2024,'CIN','D'),(2024,'HOU','O'),(2024,'SF','D'),(2024,'SEA','O'),(2025,'LAC','O'),(2025,'PHI','O'),(2025,'TB','O'),(2025,'DET','O'),(2025,'WAS','D'),(2025,'DAL','D')]:
    d=season(s); n=len(d)
    mo=sum(v[0] for v in d.values())/n
    if side=='O':
        dev=d[team][0]-mo; rank=1+sum(1 for v in d.values() if v[0]>d[team][0])
        prev=season(s-1); pdev=prev[team][0]-sum(v[0] for v in prev.values())/len(prev)
    else:
        dev=mo-d[team][1]; rank=1+sum(1 for v in d.values() if v[1]<d[team][1])
        prev=season(s-1); pdev=sum(v[1] for v in prev.values())/len(prev)-prev[team][1]
    print(s,team,side,'dev %.1f'%dev,'rank',rank,'of',n,'prev dev %.1f'%pdev, 'games',pf[(s,team)][2])
print('---')
def devs(s):
    d=season(s); n=len(d); mo=sum(v[0] for v in d.values())/n; md=sum(v[1] for v in d.values())/n
    return {t:(v[0]-mo, md-v[1]) for t,v in d.items()}
changed={2024:'CHI DAL JAX LV NE NO NYJ'.split(),2025:'ARI ATL BAL BUF CLE LV MIA NYG PIT TEN'.split()}
fired={2024:{('ATL','D'),('CIN','D'),('HOU','O'),('SF','D'),('SEA','O')},2025:{('LAC','O'),('PHI','O'),('TB','O'),('DET','O'),('WAS','D'),('DAL','D')}}
for rule in ['below','decline','below&decline','below|decline']:
  tot=[0,0,0]
  for s in (2024,2025):
    cur,prev=devs(s),devs(s-1)
    for t in cur:
        if t in changed[s]: continue
        for i,side in enumerate('OD'):
            if t not in prev: continue
            b=cur[t][i]<0; dcl=cur[t][i]<prev[t][i]
            e={'below':b,'decline':dcl,'below&decline':b and dcl,'below|decline':b or dcl}[rule]
            f=(t,side) in fired[s]
            tot[0]+=1; tot[1]+=e; tot[2]+=f and e
  print(rule,'slots',tot[0],'exposed',tot[1],'fired&exposed',tot[2],'q=%.3f'%(tot[2]/tot[1]))
# long-run exposure share
ex=n=0
for s in range(2000,2026):
    cur,prev=devs(s),devs(s-1)
    for t in cur:
        if t not in prev: continue
        for i in (0,1):
            n+=1; ex+= cur[t][i]<0 and cur[t][i]<prev[t][i]
print('long-run below&decline share %.3f of %d'%(ex/n,n))
