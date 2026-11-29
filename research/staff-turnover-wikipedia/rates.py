"""Yearly S&C-head and head-coach change rates from chains.txt (python3 -I rates.py)."""
import re, sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
ALIAS = {'ajneibel': 'ajneibel', 'drthomasstallworth': 'thomasstallworth', 'kentjohnson': 'kentjohnston',
         'tomkanavu': 'tomkanavy', 'seanpayton': 'seanpayton'}
def norm(s):
    k = re.sub(r'[^a-z]', '', s.lower())
    return ALIAS.get(k, k)
def expand(chain):
    out = {}
    for part in chain.split('; '):
        m = re.match(r'(.*) (\d{4})(?:-(\d{4}))?$', part.strip())
        name, a, b = m.group(1), int(m.group(2)), int(m.group(3) or m.group(2))
        for y in range(a, b + 1):
            out[y] = None if name in ('-', 'Vacant') else name
    return out
clubs, cur = {}, None
for line in open(os.path.join(HERE, 'chains.txt')):
    if not line.startswith(' '):
        cur = line.strip(); clubs[cur] = {}
    elif line.strip().startswith(('HC:', 'S&C:')):
        k, v = line.strip().split(': ', 1); clubs[cur][k] = expand(v)
clubs['Houston Texans']['S&C'][2021] = 'Mike Eubanks'  # misparse fix, see README
hc = [0, 0]; sc = [0, 0]; after = [0, 0]; stay = [0, 0]
for c, d in clubs.items():
    for y in range(2010, 2025):
        h0, h1 = d['HC'].get(y), d['HC'].get(y + 1)
        s0, s1 = d['S&C'].get(y), d['S&C'].get(y + 1)
        if h0 and h1:
            hc[1] += 1; hc[0] += norm(h0) != norm(h1)
        if s0 and s1:
            sc[1] += 1; ch = norm(s0) != norm(s1); sc[0] += ch
            if h0 and h1:
                b = after if norm(h0) != norm(h1) else stay
                b[1] += 1; b[0] += ch
r = lambda p: f'{p[0]}/{p[1]} = {p[0]/p[1]:.3f}'
print('head coach changed, yearly         ', r(hc))
print('S&C head changed, yearly           ', r(sc))
print('S&C changed | head coach changed   ', r(after))
print('S&C changed | head coach stayed    ', r(stay))
