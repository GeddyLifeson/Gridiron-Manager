import json,sys,collections
R=json.load(open(sys.argv[1]))['R']
out=[];agg=collections.defaultdict(lambda: collections.Counter())
for y in range(2019,2024):
  v=R['pfr'][f'padv|{y}'];t=[x for k,x in v['t'].items() if 'play_type' in k][0]
  open(f'{sys.argv[2]}/pfr-passing-play-type-{y}.tsv','w').write(f'# {v["u"]}\n'+t)
  for r in t.split('\n')[2:]:
    r=r.split('\t')
    if not r or not r[0].isdigit(): continue
    tm=r[2];n=lambda i:int(r[i] or 0)
    for key,i in (('att',8),('rpo_pass',12),('rpo_rush',14),('pa',16)): agg[(y,tm)][key]+=n(i)
def share(years,teams=None):
  c=collections.Counter()
  for (y,tm),v in agg.items():
    if y in years and (teams is None or tm in teams): c.update(v)
  return c['pa']/c['att'], (c['rpo_pass']+c['rpo_rush'])/(c['att']+0.0), c
yrs=[2022,2023]
L=share(yrs);print('league 2022-23 PA/att %.3f RPO(pass+rush)/att %.3f'%L[:2], dict(L[2]))
for name,tms in [('WZPA SF LAR MIA GNB MIN',{'SFO','LAR','MIA','GNB','MIN'}),('RPO-heavy IND PHI KAN GNB',{'IND','PHI','KAN','GNB'}),('SF',{'SFO'}),('KC',{'KAN'})]:
  s=share(yrs,tms);print(name,'PA %.3f (x%.2f)  RPO %.3f (x%.2f)'%(s[0],s[0]/L[0],s[1],s[1]/L[1]))
for y in range(2019,2024):
  s=share([y]);print(y,'PA %.3f RPO %.3f'%s[:2])
