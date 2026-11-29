// State distances for recruiting areas (MA-90): builds `packages/league/src/recruiting/data/state-centers.json`
// from the US Census Bureau's 2020 centers of population by state (CenPop2020_Mean_ST.txt,
// https://www2.census.gov/geo/docs/reference/cenpop2020/CenPop2020_Mean_ST.txt).
//
// census.gov is not reachable from the build containers, so the Census file is read through three
// independent published copies, kept in research/state-centers/, and the build refuses to run unless they
// agree to the last printed digit for every state they carry:
//   a. FarzinAhmadi/disease-surveillance-hub states_data.csv (the Census file as CSV, 52 rows)
//   b. cran/USpopcenters data/state2020.rda (CRAN package, CC0, decoded to CSV with pyreadr; its docs cite
//      the Census file above as the source)
//   c. graphty-org/graphty-monorepo graph-samples/data/contiguous-usa.ts (48 states and DC; its header
//      records the Census file's sha256)
//
// Run:  npx tsx packages/league/test/recruiting/tools/build-state-centers.ts
//
// Method: distance between two states = great-circle distance between their centers of population on a
// sphere of radius 6371.0088 km (IUGG mean Earth radius), rounded to the whole km. A center of population
// is where the state's people are on average, which is where its high school players are, closer than the
// map center (a large empty state like Texas or California has its people far from its middle).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import regionsJson from '../../../src/recruiting/data/regions.json' with { type: 'json' };

const ROOT = join(import.meta.dirname, '../../../../..');
const DIR = join(ROOT, 'research/state-centers');
const OUT = join(import.meta.dirname, '../../../src/recruiting/data/state-centers.json');
const STATES = (regionsJson as unknown as { states: string[] }).states;

const NAME_TO_CODE: Record<string, string> = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT',
  Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID',
  Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME',
  Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO',
  Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM',
  'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR',
  Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN',
  Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV',
  Wisconsin: 'WI', Wyoming: 'WY', 'Puerto Rico': 'PR',
};

interface Center { lat: string; lon: string; pop: string }

function fromCsv(file: string): Map<string, Center> {
  const out = new Map<string, Center>();
  const lines = readFileSync(join(DIR, file), 'utf8').trim().split(/\r?\n/);
  const head = lines[0]!.split(',');
  const at = (k: string): number => head.indexOf(k);
  for (const line of lines.slice(1)) {
    const f = line.split(',');
    const code = NAME_TO_CODE[f[at('STNAME')]!];
    if (!code) throw new Error(`unknown state ${f[at('STNAME')]} in ${file}`);
    out.set(code, { lat: f[at('LATITUDE')]!, lon: f[at('LONGITUDE')]!, pop: f[at('POPULATION')]! });
  }
  return out;
}

function fromGraphty(file: string): Map<string, Center> {
  const text = readFileSync(join(DIR, file), 'utf8');
  const list = (key: string): string[] => {
    const m = new RegExp(`${key}:\\s*\\{[^\\[]*\\[([^\\]]*)\\]`).exec(text);
    if (!m) throw new Error(`no ${key} in ${file}`);
    return m[1]!.split(',').map((s) => s.trim().replace(/"/g, '')).filter((s) => s.length > 0);
  };
  const ids = (/ids:\s*\[([^\]]*)\]/.exec(text)![1]!).split(',').map((s) => s.trim().replace(/"/g, '')).filter(Boolean);
  const lat = list('latitude'), lon = list('longitude'), pop = list('population');
  const out = new Map<string, Center>();
  ids.forEach((id, i) => out.set(id, { lat: lat[i]!, lon: lon[i]!, pop: pop[i]! }));
  return out;
}

const copies = {
  a: fromCsv('copy-a-disease-surveillance-hub.csv'),
  b: fromCsv('copy-b-USpopcenters-state2020.csv'),
  c: fromGraphty('copy-c-graphty-contiguous-usa.ts.txt'),
};

// Same value printed to six places in every copy that carries the state.
const same = (x: string, y: string): boolean => Number(x).toFixed(6) === Number(y).toFixed(6);
const centers: Record<string, { lat: number; lon: number; population: number; copies: number }> = {};
for (const code of STATES) {
  const seen = Object.values(copies).map((m) => m.get(code)).filter((c): c is Center => c !== undefined);
  if (seen.length < 2) throw new Error(`${code}: fewer than two copies`);
  for (const c of seen.slice(1)) {
    if (!same(c.lat, seen[0]!.lat) || !same(c.lon, seen[0]!.lon) || c.pop !== seen[0]!.pop) throw new Error(`${code}: copies disagree`);
  }
  centers[code] = { lat: Number(seen[0]!.lat), lon: Number(seen[0]!.lon), population: Number(seen[0]!.pop), copies: seen.length };
}

const R = 6371.0088;
const rad = (d: number): number => (d * Math.PI) / 180;
function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

// Row order follows `states`; km[i][j] is the distance from states[i] to states[j].
const kmTable = STATES.map((x) => STATES.map((y) => km(centers[x]!, centers[y]!)));
const three = STATES.filter((s) => centers[s]!.copies === 3).length;
writeFileSync(OUT, `${JSON.stringify({
  $comment: 'Built by packages/league/test/recruiting/tools/build-state-centers.ts. US Census Bureau 2020 centers of population by state (CenPop2020_Mean_ST.txt), read through three published copies that agree for every state (Alaska and Hawaii are in two). km = great-circle distance between centers, radius 6371.0088 km. Regenerate, do not edit.',
  fact: 'F-recruiting-area-0011',
  status: 'Verified',
  source: 'https://www2.census.gov/geo/docs/reference/cenpop2020/CenPop2020_Mean_ST.txt',
  states: STATES,
  centers: Object.fromEntries(STATES.map((s) => [s, { lat: centers[s]!.lat, lon: centers[s]!.lon }])),
  km: kmTable,
})}\n`);
console.log(`wrote ${OUT}: ${STATES.length} states, ${three} in all three copies, ${STATES.length - three} in two`);
