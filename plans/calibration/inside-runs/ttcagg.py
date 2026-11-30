import json,sys
K={}
for line in sys.stdin:
    line=line.strip()
    if not line.startswith('{'): continue
    for k,v in json.loads(line).items():
        a=K.setdefault(k,{'n':0,'rel':[],'ri':{},'rt':[],'sack':0,'set':[],'yds':0,'att':0,'cmp':0})
        a['n']+=v['n']; a['rel']+=v['rel']; a['sack']+=v['sack']; a['set']+=v['set']; a['yds']+=v['yds']; a['att']+=v['att']; a['cmp']+=v['cmp']; a['int']=a.get('int',0)+v.get('int',0)
        for r,c in v['ri'].items(): a['ri'][r]=a['ri'].get(r,0)+c
        for j,l in enumerate(v['rt']):
            while len(a['rt'])<=j: a['rt'].append([])
            a['rt'][j]+=l
avg=lambda l: sum(l)/len(l) if l else float('nan')
allrel=[]
for k,a in sorted(K.items(), key=lambda x:-avg(x[1]['rel'])):
    if len(a['rel'])<15: continue
    allrel+=a['rel']
    ri=' '.join(f"{r}:{100*c/a['n']:.0f}" for r,c in sorted(a['ri'].items()))
    rts=' '.join(f"{avg(l):.2f}({len(l)})" for l in a['rt'][:5])
    print(f"{k[:24]:24} n{a['n']:4} set {avg(a['set']):.2f} rel {avg(a['rel']):.2f} sk {100*a['sack']/a['n']:4.1f} ypa {a['yds']/max(1,a['att']):5.2f} cmp {100*a['cmp']/max(1,a['att']):4.1f} int {100*a.get('int',0)/max(1,a['att']):4.1f} | reads {rts} | thrownAt {ri}")
