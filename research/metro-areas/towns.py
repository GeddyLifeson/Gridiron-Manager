"""Metro membership of every hometown town (names/hometowns.json), read the same three ways as the world sites (fetch.py).

A town's point is the coordinate the hometown table ships (2 decimals). A town is in a metro only if all three paths name
the same MSA (or all three name none); a town the paths disagree on is listed as unresolved and the build keeps no metro
for it. Output: towns.json (raw answers per path). Run: python3 -I towns.py (needs network; about 6,200 points, 16 at once).
"""
import io, json, os, re, sys, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch

GAZ = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_place_national.zip'
SUFFIX = re.compile(r' (city|town|village|borough|CDP|municipality|township|city and borough|urban county|metropolitan government|consolidated government|unified government|metro government|\(balance\))+$')

def gazetteer():
    """Census 2023 Gazetteer places: (name without its legal suffix, state) -> internal point. Ambiguous names drop."""
    import zipfile
    raw = fetch.get(GAZ, '2023_Gaz_place_national.zip')
    z = zipfile.ZipFile(io.BytesIO(raw)); txt = z.read(z.namelist()[0]).decode('latin-1').splitlines()
    h = [c.strip() for c in txt[0].split('\t')]; ix = {c: h.index(c) for c in ('USPS', 'NAME', 'INTPTLAT', 'INTPTLONG')}
    m = {}
    for line in txt[1:]:
        r = [c.strip() for c in line.split('\t')]
        nm = SUFFIX.sub('', r[ix['NAME']]); k = (nm.lower(), r[ix['USPS']])
        pt = (round(float(r[ix['INTPTLAT']]), 4), round(float(r[ix['INTPTLONG']]), 4))
        m[k] = pt if k not in m else None
    return m, fetch.sha(raw)

def towns(gaz):
    """Every shipped town with its point: the table's own coordinate, else the Gazetteer internal point."""
    d = json.load(open(os.path.join(fetch.ROOT, 'packages/football-content/data/names/hometowns.json')))
    for st, v in sorted(d['states'].items()):
        for name, n, lat, lon in v.get('towns', []):
            if lat is not None and lon is not None: yield f'{name}, {st}', lat, lon, 'table'
            else:
                pt = gaz.get((name.lower(), st))
                yield (f'{name}, {st}', pt[0], pt[1], 'gazetteer') if pt else (f'{name}, {st}', None, None, 'none')

def ask(pt):
    lat, lon = pt; k = fetch.key(lat, lon)
    a = json.loads(fetch.get(fetch.GEOCODER.format(lat=lat, lon=lon), f'geo-{k}.json'))['result']['geographies']
    b = json.loads(fetch.get(fetch.FCC.format(lat=lat, lon=lon), f'fcc-{k}.json')).get('results') or []
    return k, a, b

def main():
    l1, l1sha = fetch.list1(); l0, l0sha = fetch.list1_2020(); nb, nbsha = fetch.nber(); polys, gsha = fetch.counties_geo()
    gaz, gazsha = gazetteer()
    rows = list(towns(gaz))
    pts = sorted({(lat, lon) for _, lat, lon, _ in rows if lat is not None})
    with ThreadPoolExecutor(16) as ex:
        answers = {k: (a, b) for k, a, b in ex.map(ask, pts)}
    seen = {}
    for lat, lon in pts:
        k = fetch.key(lat, lon); a, b = answers[k]
        ac = a.get('Counties') or []; am = a.get('Metropolitan Statistical Areas') or []
        r = {'a': {'county': ac[0]['GEOID'] if ac else None, 'msa': am[0]['CBSA'] if am else None},
             'b': {'county': b[0]['county_fips'] if b else None},
             'c': {'county': fetch.county_c(polys, lat, lon)}}
        bc = r['b']['county']
        r['b']['msa'] = (l0 if bc and bc.startswith('09') else l1).get(bc, (None, None))[0]
        r['c']['msa'] = nb.get(r['c']['county'], (None, None))[0]
        r['agree'] = r['a']['msa'] == r['b']['msa'] == r['c']['msa']
        seen[k] = r
    titles = {c: t for (c, t) in l1.values()}
    out = [({'town': t, 'point': src, 'key': fetch.key(lat, lon), **seen[fetch.key(lat, lon)]} if lat is not None else {'town': t, 'point': src, 'key': None, 'agree': False})
           for t, lat, lon, src in rows]
    meta = {'list1_2023.xlsx': {'url': fetch.LIST1, 'sha256': l1sha}, 'cbsa2fipsxw_2023.csv': {'url': fetch.NBER, 'sha256': nbsha},
            'list1_2020.xls': {'url': fetch.LIST1_2020, 'sha256': l0sha}, 'tl_2023_us_county.zip': {'url': fetch.TIGER, 'sha256': gsha},
            '2023_Gaz_place_national.zip': {'url': GAZ, 'sha256': gazsha}, 'geocoder': fetch.GEOCODER, 'fcc': fetch.FCC, 'read': time.strftime('%Y-%m-%d')}
    json.dump({'sources': meta, 'titles': {m: titles.get(m) for m in sorted({s['a']['msa'] for s in out if s.get('a') and s['a']['msa']})}, 'towns': out},
              open(os.path.join(fetch.HERE, 'towns.json'), 'w'), indent=0)
    bad = [s for s in out if not s['agree']]
    print(len(out), 'towns;', sum(1 for s in out if s['agree'] and s['a']['msa']), 'in a metro;', sum(1 for s in out if s['point'] == 'gazetteer'), 'gazetteer points;', sum(1 for s in out if s['point'] == 'none'), 'no point', len(bad), 'unresolved')
    for s in bad[:40]: print(' ', s['town'], s['key'], s.get('a'), s.get('b'), s.get('c'))

if __name__ == '__main__': main()
