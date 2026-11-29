"""Builds packages/football-content/data/world/metro-areas.json from sites.json (fetch.py). Refuses unless every
site's three paths agree. Run: python3 -I build.py"""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
d = json.load(open(os.path.join(HERE, 'sites.json')))
bad = [s['site'] for s in d['sites'] if not s['agree']]
if bad: raise SystemExit(f'paths disagree for {bad}')
metros, places, sites = {}, {}, {}
for s in d['sites']:
    m = s['a']['msa']
    if m: metros[m] = s['msaTitle']
    places[s['key']] = m
    sites[s['site']] = m
t = json.load(open(os.path.join(HERE, 'towns.json')))
towns, unresolved = {}, []
for r in t['towns']:
    if r['agree']:
        towns[r['town']] = r['a']['msa']
        if r['a']['msa']: metros.setdefault(r['a']['msa'], t['titles'][r['a']['msa']])
    else:
        towns[r['town']] = None; unresolved.append(r['town'])
out = {
  'schema': 1,
  'note': 'Metropolitan area (OMB Metropolitan Statistical Area, July 2023 delineation) of every world site: club stadiums, schools and reference locations. Fictional sites stand at real coordinates; each was read three ways (Census geocoder; FCC county + OMB list 1; TIGER/Line 2023 county shape + NBER crosswalk) and kept only where all three agree (fact F-draft-circuit-0008). null = not in a metropolitan area. places is keyed by the site latitude,longitude to 4 decimals, as the world places carry them. Built by research/metro-areas/build.py.',
  'facts': ['F-draft-circuit-0008'],
  'sources': d['sources'],
  'metros': dict(sorted(metros.items())),
  'places': dict(sorted(places.items())),
  'sites': dict(sorted(sites.items())),
  'townsNote': 'Hometown towns (names/hometowns.json, "City, ST") read the same three ways at the table point, or at the Census 2023 Gazetteer internal point where the table has none (research/metro-areas/towns.py). A town the three reads disagree on, or with no point, holds null and is listed in unresolvedTowns.',
  'townSources': t['sources'],
  'towns': dict(sorted(towns.items())),
  'unresolvedTowns': sorted(unresolved),
}
p = os.path.join(ROOT, 'packages/football-content/data/world/metro-areas.json')
json.dump(out, open(p, 'w'), indent=1); open(p, 'a').write('\n')
print(len(metros), 'metros,', len(places), 'places,', len(sites), 'sites,', len(towns), 'towns,', len(unresolved), 'unresolved ->', p)
