import json,re,sys
d=json.load(open(sys.argv[1]))
C=d['c'] if 'c' in d else d
def parse(v):
    p=v.split('|',3);rows=[r.split(':',1) for r in p[3].split(';') if ':' in r] if len(p)>3 else []
    return p[0],p[1],rows
def head_sc(rows):
    def rank(t):
        t=t.lower()
        if re.search(r'assist|assoc|intern|apprentice|fellow|quality|therap|science|nutrition|trainer|admin',t): return 9
        if re.search(r'head.*strength|strength.*head',t): return 0
        if re.search(r'director',t) and re.search(r'strength|performance',t): return 1
        if re.search(r'strength|conditioning',t): return 2
        return 9
    c=sorted([(rank(t),i,n) for i,(t,n) in enumerate(rows)])
    c=[x for x in c if x[0]<9]
    return {c[0][2]} if c else set()
def _old(rows):
    # head S&C: title with strength/conditioning or performance, excluding assistant/assoc
    c=[n for t,n in rows if re.search(r'strength|conditioning',t,re.I) and not re.search(r'assist|assoc|coordinator of|intern|apprentice|fellow|quality',t,re.I)]
    if not c: c=[n for t,n in rows if re.search(r'director.*(performance)',t,re.I)]
    return set(c)
def hc(rows): return set(n for t,n in rows if re.fullmatch(r'\s*head coach\s*',t,re.I))
def gm(rows): return set(n for t,n in rows if re.search(r'game manage',t,re.I))
clubs=sorted(set(k.split('|')[0] for k in C))
res={'sc':[0,0],'sc_hcch':[0,0],'sc_hcst':[0,0],'gm':[0,0],'hc':[0,0]}
lines=[]
for c in clubs:
    for y in range(2018,2025):
        a=C.get(f'{c}|{y}');b=C.get(f'{c}|{y+1}')
        if not a or not b: continue
        sa,ta,ra=parse(a);sb,tb,rb=parse(b)
        if sa!='200' or sb!='200' or ta==tb: continue
        h1,h2=hc(ra),hc(rb);s1,s2=head_sc(ra),head_sc(rb);g1,g2=gm(ra),gm(rb)
        hcch=None
        if h1 and h2:
            hcch=not(h1&h2);res['hc'][0]+=hcch;res['hc'][1]+=1
        if s1 and s2:
            ch=not(s1&s2);res['sc'][0]+=ch;res['sc'][1]+=1
            if hcch is True: res['sc_hcch'][0]+=ch;res['sc_hcch'][1]+=1
            if hcch is False: res['sc_hcst'][0]+=ch;res['sc_hcst'][1]+=1
            lines.append(f'{c}\t{y}->{y+1}\t{ta}->{tb}\tHC {"/".join(h1)}->{"/".join(h2)}\tSC {"/".join(s1)}->{"/".join(s2)}\t{"CHANGED" if ch else ""}')
        if g1 and g2: res['gm'][0]+=(not(g1&g2));res['gm'][1]+=1
        elif g1 and not g2: res.setdefault('gm_gone',0);res['gm_gone']=res.get('gm_gone',0)+1
print(json.dumps(res))
for k in ['sc','sc_hcch','sc_hcst','gm','hc']:
    a,b=res[k][:2];print(k,a,b,round(a/b,3) if b else None)
open('sc_pairs.tsv','w').write('\n'.join(lines))
