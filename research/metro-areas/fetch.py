"""Metro membership of every world site (stadiums, schools, reference locations), read three independent ways.

Path A: Census TIGERweb geocoder, coordinates -> county and Metropolitan Statistical Area (current vintage).
Path B: FCC Area API, coordinates -> county (2020 blocks); county -> MSA by the OMB/Census July 2023 delineation (list1_2023.xlsx).
Path C: Census TIGER/Line 2023 county shapes (legal extent, water included), point in polygon -> county; county -> MSA
        by the NBER 2023 crosswalk.
Connecticut: its 2022 planning regions replaced counties in the 2023 files, but the FCC answers in 2020 counties, so
path B reads a Connecticut county against the OMB March 2020 delineation (list1_2020.xls).

A site is in a metro only if all three paths name the same MSA (or all three name none). Output: sites.json (raw
answers per path, kept so the build can be re-checked) and summary lines. Run: python3 -I fetch.py (needs network).
"""
import hashlib, io, json, os, sys, time, urllib.request, csv
import openpyxl, shapefile, xlrd, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
CACHE = os.path.join(HERE, '.cache')  # untracked raw downloads
os.makedirs(CACHE, exist_ok=True)

LIST1 = 'https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx'
NBER = 'https://data.nber.org/cbsa-csa-fips-county-crosswalk/2023/cbsa2fipsxw_2023.csv'
TIGER = 'https://www2.census.gov/geo/tiger/TIGER2023/COUNTY/tl_2023_us_county.zip'
LIST1_2020 = 'https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2020/delineation-files/list1_2020.xls'
GEOCODER = 'https://geocoding.geo.census.gov/geocoder/geographies/coordinates?x={lon}&y={lat}&benchmark=Public_AR_Current&vintage=Current_Current&layers=Counties,Metropolitan%20Statistical%20Areas&format=json'
FCC = 'https://geo.fcc.gov/api/census/area?lat={lat}&lon={lon}&censusYear=2020&format=json'

def get(url, name=None, tries=4):
    path = os.path.join(CACHE, name) if name else None
    if path and os.path.exists(path):
        return open(path, 'rb').read()
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'research-script'})
            data = urllib.request.urlopen(req, timeout=60).read()
            if path: open(path, 'wb').write(data)
            return data
        except Exception as e:
            if i == tries - 1: raise
            time.sleep(2 ** i)

def sha(b): return hashlib.sha256(b).hexdigest()

def key(lat, lon): return f'{lat:.4f},{lon:.4f}'

def sites():
    pro = json.load(open(os.path.join(ROOT, 'packages/football-content/data/world/pro-league.json')))
    col = json.load(open(os.path.join(ROOT, 'packages/football-content/data/world/college.json')))
    loc = json.load(open(os.path.join(ROOT, 'packages/football-content/data/world/reference-locations.json')))
    out = []
    for s in pro['stadiums']: out.append((s['clubId'], s['latitude'], s['longitude']))
    for s in col['schools']: out.append((s['id'], s['latitude'], s['longitude']))
    for l in loc['locations']: out.append(('location.' + l['id'], l['lat'], l['lon']))
    return out

def list1():
    raw = get(LIST1, 'list1_2023.xlsx')
    ws = openpyxl.load_workbook(io.BytesIO(raw), read_only=True).active
    rows = list(ws.iter_rows(values_only=True))
    hdr = next(i for i, r in enumerate(rows) if r and r[0] == 'CBSA Code')
    h = rows[hdr]
    ix = {n: h.index(n) for n in ('CBSA Code', 'CBSA Title', 'Metropolitan/Micropolitan Statistical Area', 'FIPS State Code', 'FIPS County Code')}
    m = {}
    for r in rows[hdr + 1:]:
        if not r or not r[ix['FIPS State Code']]: continue
        fips = f"{int(r[ix['FIPS State Code']]):02d}{int(r[ix['FIPS County Code']]):03d}"
        if r[ix['Metropolitan/Micropolitan Statistical Area']] == 'Metropolitan Statistical Area':
            m[fips] = (str(r[ix['CBSA Code']]), r[ix['CBSA Title']])
    return m, sha(raw)

def list1_2020():
    raw = get(LIST1_2020, 'list1_2020.xls')
    sh = xlrd.open_workbook(file_contents=raw).sheet_by_index(0)
    rows = [sh.row_values(i) for i in range(sh.nrows)]
    hdr = next(i for i, r in enumerate(rows) if r and r[0] == 'CBSA Code'); h = rows[hdr]
    ix = {n: h.index(n) for n in ('CBSA Code', 'CBSA Title', 'Metropolitan/Micropolitan Statistical Area', 'FIPS State Code', 'FIPS County Code')}
    m = {}
    for r in rows[hdr + 1:]:
        if not r[ix['FIPS State Code']]: continue
        fips = f"{int(r[ix['FIPS State Code']]):02d}{int(r[ix['FIPS County Code']]):03d}"
        if r[ix['Metropolitan/Micropolitan Statistical Area']] == 'Metropolitan Statistical Area':
            m[fips] = (str(r[ix['CBSA Code']]).split('.')[0], r[ix['CBSA Title']])
    return m, sha(raw)

def nber():
    raw = get(NBER, 'cbsa2fipsxw_2023.csv')
    m = {}
    for r in csv.DictReader(io.StringIO(raw.decode('latin-1'))):
        if not r.get('fipsstatecode'): continue
        if r['metropolitanmicropolitanstatis'].strip() != 'Metropolitan Statistical Area': continue
        m[f"{int(r['fipsstatecode']):02d}{int(r['fipscountycode']):03d}"] = (r['cbsacode'].strip(), r['cbsatitle'].strip())
    return m, sha(raw)

def pip(pt, ring):
    x, y = pt; inside = False; n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]; x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: inside = not inside
    return inside

def counties_geo():
    raw = get(TIGER, 'tl_2023_us_county.zip')
    z = zipfile.ZipFile(io.BytesIO(raw))
    rd = shapefile.Reader(shp=io.BytesIO(z.read('tl_2023_us_county.shp')), dbf=io.BytesIO(z.read('tl_2023_us_county.dbf')), shx=io.BytesIO(z.read('tl_2023_us_county.shx')))
    gi = [f[0] for f in rd.fields[1:]].index('GEOID')
    polys = []
    for sr in rd.iterShapeRecords():
        shp = sr.shape; parts = list(shp.parts) + [len(shp.points)]
        rings = [shp.points[parts[i]:parts[i + 1]] for i in range(len(parts) - 1)]
        polys.append((sr.record[gi], shp.bbox, rings))
    return polys, sha(raw)

def county_c(polys, lat, lon):
    for fid, bb, rings in polys:
        if not (bb[0] <= lon <= bb[2] and bb[1] <= lat <= bb[3]): continue
        # even-odd over all rings: outer rings and holes alike
        if sum(1 for r in rings if pip((lon, lat), r)) % 2 == 1: return fid
    return None

def main():
    l1, l1sha = list1(); l0, l0sha = list1_2020(); nb, nbsha = nber(); polys, gsha = counties_geo()
    seen = {}; out = []
    for sid, lat, lon in sites():
        k = key(lat, lon)
        if k not in seen:
            a = json.loads(get(GEOCODER.format(lat=lat, lon=lon), f'geo-{k}.json'))['result']['geographies']
            ac = a.get('Counties') or []; am = a.get('Metropolitan Statistical Areas') or []
            b = json.loads(get(FCC.format(lat=lat, lon=lon), f'fcc-{k}.json')).get('results') or []
            seen[k] = {
                'a': {'county': ac[0]['GEOID'] if ac else None, 'msa': am[0]['CBSA'] if am else None, 'msaName': am[0]['BASENAME'] if am else None},
                'b': {'county': b[0]['county_fips'] if b else None},
                'c': {'county': county_c(polys, lat, lon)},
            }
            r = seen[k]
            bc = r['b']['county']
            r['b']['msa'] = (l0 if bc and bc.startswith('09') else l1).get(bc, (None, None))[0]
            r['c']['msa'] = nb.get(r['c']['county'], (None, None))[0]
            r['agree'] = r['a']['msa'] == r['b']['msa'] == r['c']['msa']
            r['msaTitle'] = next((t for (c, t) in l1.values() if c == r['a']['msa']), None)
        out.append({'site': sid, 'lat': lat, 'lon': lon, 'key': k, **seen[k]})
    meta = {'list1_2023.xlsx': {'url': LIST1, 'sha256': l1sha}, 'cbsa2fipsxw_2023.csv': {'url': NBER, 'sha256': nbsha},
            'list1_2020.xls': {'url': LIST1_2020, 'sha256': l0sha}, 'tl_2023_us_county.zip': {'url': TIGER, 'sha256': gsha}, 'geocoder': GEOCODER, 'fcc': FCC,
            'read': time.strftime('%Y-%m-%d')}
    json.dump({'sources': meta, 'sites': out}, open(os.path.join(HERE, 'sites.json'), 'w'), indent=1)
    bad = [s for s in out if not s['agree']]
    print(len(out), 'sites;', sum(1 for s in out if s['a']['msa']), 'in a metro;', len(bad), 'disagree')
    for s in bad: print(' ', s['site'], s['key'], s['a'], s['b'], s['c'])

if __name__ == '__main__': main()
