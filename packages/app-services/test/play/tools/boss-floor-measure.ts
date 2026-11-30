// Calibration of the boss's standards floor (coach-ai boss `floor_base`, `floor_slope`, S4.5.1) against the
// sourced let-go rate of NFL assistants (facts/assistant-review.json F-assistant-review-0012: 4.3% of assistant
// slots let go per offseason under head coaches who stayed).
//
// Plays a small world's career year season after season (the seat's games delegated through the reference
// resolver, the world's own games through the TEST DOUBLE below). Two measurements per season:
//   1. the real counts: the turnover step's digest (`staff_review_kept|role_reduced|not_renewed`), caught by
//      wrapping the career's world systems;
//   2. the season's reviews rebuilt from the work record the same way world/turnover/staff-review.ts reads it
//      (season areas, boss = holder of the seat above, losing season), written as JSON lines so the floor can be
//      swept offline (`--sweep=1`) without replaying seasons.
//
//   npx tsx packages/app-services/test/play/tools/boss-floor-measure.ts [--seasons=4] [--seed=HEX] [--out=FILE]
//   npx tsx packages/app-services/test/play/tools/boss-floor-measure.ts --sweep=FILE [--standard=0 for the raw overall]
//   npx tsx packages/app-services/test/play/tools/boss-floor-measure.ts --steady=FILE [--sds=0,4,8] [--reps=5]
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { boss as bossAi } from '@gm/coach-ai';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, staffWorkState } from '../../../src/play/index.ts';
import { appWorldContent } from '../../../src/newgame/content.ts';
import { worldLogInput } from '../../../src/newgame/event-types.ts';

const arg = (k: string, d: string): string => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;

interface Row { season: number; personId: number; teamId: number; bossId: number; losing: boolean; areas: Record<string, number>; rung?: number; positionId?: string; side?: string | null }

/**
 * Offline replay of the S4.5.1 rule over recorded reviews for one floor: not-renewed share per review, overall and
 * by rung. With `standard` each season's overall is marked against the job's standard (staff-review.ts SR-6), the
 * way world/turnover/coaches.ts staffReviews does it.
 */
function sweep(rows: readonly Row[], floor: number, standard: boolean): { reviews: number; reduced: number; notRenewed: number; byRung: Record<number, [number, number]> } {
  const marks = new Map<Row, number>();
  for (const season of new Set(rows.map((r) => r.season))) {
    const these = rows.filter((r) => r.season === season);
    const std = turnover.jobStandard(these.map((r) => ({ teamId: r.teamId, job: r.positionId ?? '', areas: turnover.driftedAreas(r.areas, r.losing) })));
    for (const r of these) {
      const d = turnover.driftedAreas(r.areas, r.losing);
      const raw = Object.values(d).reduce((s, x) => s + x, 0) / Object.keys(d).length;
      marks.set(r, standard ? std.overall(r.positionId ?? '', raw) : raw);
    }
  }
  const last = new Map<number, { bossId: number; overall: number }>();
  const gone = new Set<number>();
  const byRung: Record<number, [number, number]> = {};
  let reviews = 0, reduced = 0, notRenewed = 0;
  for (const r of [...rows].sort((a, b) => a.season - b.season || a.personId - b.personId)) {
    if (gone.has(r.personId)) continue;
    const overall = marks.get(r)!;
    const prev = last.get(r.personId);
    const lastOverall = prev && prev.bossId === r.bossId ? prev.overall : null;
    last.set(r.personId, { bossId: r.bossId, overall });
    reviews++;
    const k = byRung[r.rung ?? -1] ??= [0, 0];
    k[1]++;
    if (overall < floor && lastOverall !== null && lastOverall < floor) { notRenewed++; k[0]++; gone.add(r.personId); } else if (overall < floor) reduced++;
  }
  return { reviews, reduced, notRenewed, byRung };
}

/** Deterministic standard normal draws for the offline replay (mulberry32 + Box-Muller); not the game's streams. */
function normals(seed: number): () => number {
  let a = seed >>> 0;
  const u = (): number => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

/**
 * Steady-state replay with the boss's season read (coach-ai boss `season_read_sd`, SR-7): each review's overall is
 * the mark against the job's standard plus a normal read error. Every review from the third season on counts
 * (a second low season under the same boss lets him go), whether or not an earlier replayed decision let him go, so a
 * one-time purge of the first seasons does not hide the long-run rate. Also the let-go rate after losing and
 * after winning seasons (the tally: 10 of 34 firings after the 6 losing team-years of 36).
 */
function steady(rows: readonly Row[], floor: number, sd: number, reps: number): { share: number; afterLosing: number; afterWinning: number; byRung: Record<number, number> } {
  const marks = new Map<Row, number>();
  for (const season of new Set(rows.map((r) => r.season))) {
    const these = rows.filter((r) => r.season === season);
    const std = turnover.jobStandard(these.map((r) => ({ teamId: r.teamId, job: r.positionId ?? '', areas: turnover.driftedAreas(r.areas, r.losing) })));
    for (const r of these) {
      const d = turnover.driftedAreas(r.areas, r.losing);
      marks.set(r, std.overall(r.positionId ?? '', Object.values(d).reduce((s, x) => s + x, 0) / Object.keys(d).length));
    }
  }
  const first = Math.min(...rows.map((r) => r.season));
  const prevOf = new Map(rows.map((r) => [`${r.personId}:${r.season}`, r] as const));
  let n = 0, k = 0, nL = 0, kL = 0, nW = 0, kW = 0;
  const rung: Record<number, [number, number]> = {};
  for (let rep = 0; rep < reps; rep++) {
    const z = normals(1 + rep);
    const read = new Map<Row, number>();
    for (const r of rows) read.set(r, marks.get(r)! + sd * z());
    for (const r of rows) {
      if (r.season < first + Number(arg('from', '2'))) continue;
      const p = prevOf.get(`${r.personId}:${r.season - 1}`);
      // Every review counts in the share; only a second low season under the same boss lets him go.
      const out = p && p.bossId === r.bossId && read.get(r)! < floor && read.get(p)! < floor ? 1 : 0;
      n++; k += out;
      if (r.losing) { nL++; kL += out; } else { nW++; kW += out; }
      const g = rung[r.rung ?? -1] ??= [0, 0]; g[0] += out; g[1]++;
    }
  }
  return { share: k / n, afterLosing: kL / Math.max(1, nL), afterWinning: kW / Math.max(1, nW), byRung: Object.fromEntries(Object.entries(rung).map(([a, [b, c]]) => [a, +(b / c).toFixed(3)])) };
}

const steadyFile = arg('steady', '');
if (steadyFile) {
  const rows: Row[] = readFileSync(steadyFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row);
  for (const sd of arg('sds', '0,2,4,6,8,10').split(',').map(Number)) {
    for (let floor = 40; floor <= 80; floor += 1) {
      const s = steady(rows, floor, sd, Number(arg('reps', '5')));
      if (s.share < 0.02 || s.share > 0.07) continue;
      console.log(JSON.stringify({ sd, floor, share: +s.share.toFixed(4), afterLosing: +s.afterLosing.toFixed(4), afterWinning: +s.afterWinning.toFixed(4), riskRatio: +(s.afterLosing / s.afterWinning).toFixed(2), byRung: s.byRung }));
    }
  }
  process.exit(0);
}

const sweepFile = arg('sweep', '');
const STANDARD = arg('standard', '1') !== '0';
if (sweepFile) {
  const rows: Row[] = readFileSync(sweepFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row);
  const overall = rows.map((r) => { const v = Object.values(r.areas); return v.reduce((s, x) => s + x, 0) / v.length; }).sort((a, b) => a - b);
  const q = (p: number): number => +overall[Math.min(overall.length - 1, Math.floor(p * overall.length))]!.toFixed(1);
  console.log(JSON.stringify({ rows: rows.length, seasons: [...new Set(rows.map((r) => r.season))], overallQuantiles: { p01: q(0.01), p05: q(0.05), p10: q(0.1), p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9) } }));
  for (let floor = 20; floor <= 70; floor += 1) {
    const s = sweep(rows, floor, STANDARD);
    const byRung = Object.fromEntries(Object.entries(s.byRung).map(([k, [a, b]]) => [k, +(a / b).toFixed(3)]));
    console.log(JSON.stringify({ floor, reviews: s.reviews, reduced: s.reduced, notRenewed: s.notRenewed, notRenewedShare: +(s.notRenewed / s.reviews).toFixed(4), reducedShare: +(s.reduced / s.reviews).toFixed(4), byRung }));
  }
  process.exit(0);
}

const SEASONS = Number(arg('seasons', '4'));
const OUT = arg('out', '');
if (OUT) writeFileSync(OUT, '');
const ROOT = resolvePath(import.meta.dirname, '../../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
/** TEST DOUBLE for the world's own games (not a result model): a fixed small score so the loop has rows. */
const doubleGames: loop.GamePort = (req) => ({ homePoints: 10 + (req.game.homeTeamId % 7), awayPoints: 7 + (req.game.awayTeamId % 9), passPlays: 30, runPlays: 25 });

const app = appWorldContent();
const setup = generation.createSetup({
  seedHex: arg('seed', '00000000c0ffee30'), size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
  eraProgression: false, firstSeasonYear: 2026,
});
const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
// The user sits in no seat that is reviewed (a head-coach seat id is not needed: the staff runs every week).
const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });

// Catch the coach turnover digest (it runs at the first world pass of a season).
const sys = y.systems as unknown as Record<string, (ctx: unknown) => Record<string, unknown> | void>;
const caught: Record<string, unknown>[] = [];
for (const k of Object.keys(sys)) {
  const f = sys[k]!;
  sys[k] = (ctx) => { const d = f(ctx); if (d && typeof d === 'object' && 'coachOffseason' in d && d.coachOffseason) caught.push({ step: k, ...d }); return d; };
}

const seen = new Map<number, turnover.WorkTotals>();
function rowsOfSeason(): Row[] {
  const lines = new Map<number, { w: number; g: number }>();
  for (const g of world.results) {
    if (g.kind !== 'regular') continue;
    for (const [id, won] of [[g.homeTeamId, g.homePoints > g.awayPoints], [g.awayTeamId, g.awayPoints > g.homePoints]] as const) {
      const l = lines.get(id) ?? { w: 0, g: 0 }; l.g++; if (won) l.w++; lines.set(id, l);
    }
  }
  const out: Row[] = [];
  const jobs = [...world.jobs.values()].sort((a, b) => a.id - b.id);
  for (const t of world.teams) {
    const mine = jobs.filter((j) => j.teamId === t.id);
    const byId = new Map(mine.map((j) => [j.id, j] as const));
    const l = lines.get(t.id);
    for (const job of mine) {
      const id = job.holderPersonId;
      if (id === null || job.reportsToJobId === null) continue;
      const now = (staffWorkState(world).record[String(id)] ?? null) as turnover.WorkTotals | null; // the port career-year binds (CY-19)
      if (!now || Object.keys(now).length === 0) continue;
      const areas = turnover.seasonAreas(now, seen.get(id));
      seen.set(id, Object.fromEntries(Object.entries(now).map(([f, x]) => [f, { n: x.n, sum: x.sum }])));
      if (Object.keys(areas).length === 0) continue;
      const b = turnover.bossJobOf(job, byId);
      if (!b || b.holderPersonId === null) continue;
      out.push({ season: world.date.seasonYear, personId: id, teamId: t.id, bossId: b.holderPersonId, losing: l !== undefined && l.g > 0 && l.w / l.g < 0.5, areas, rung: job.rung, positionId: job.positionId, side: job.side ?? null });
    }
  }
  return out;
}

for (let n = 1; n <= SEASONS; n++) {
  const t = performance.now();
  while (y.delegateWeek());
  const rows = rowsOfSeason();
  if (OUT) for (const r of rows) appendFileSync(OUT, JSON.stringify(r) + '\n');
  y.runOffseason();
  y.delegateWeek(); // the next season's first pass runs the coach offseason (reviews of the season just played)
  const d = caught[caught.length - 1] ?? {};
  const pick = Object.fromEntries(Object.entries(d).filter(([k]) => k.startsWith('staff_review_') || k.startsWith('coordinator_fired')));
  console.log(JSON.stringify({ season: n, ms: Math.round(performance.now() - t), rowsRecorded: rows.length, digest: pick }));
}
