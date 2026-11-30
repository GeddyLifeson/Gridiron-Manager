// World team probe: how far apart a founded world's pro clubs play, in points, on the tick engine. Each club's own
// generated people fill the placeholder roster's slots by position (best primary technique first), every one of
// their attributes, body and tests; then clubs play random pairings, home and away alternating, and a least-squares
// fit gives each club's rating. Prints the true team spread (rating variance less the fit's sampling variance),
// the home edge, the one-game noise and the points per census ISS (rating against the mean primary technique of
// the 22 starters, the talent-census metric). Compare with research/tuning/margins.md section 7 (4 to 5 points).
// Usage: npx tsx scripts/world-team-probe.ts [games=544] [procs=4] [seed=00000000000000a1] [level=pro] [bodies=placeholder|only|none] [<param>=<n> ...]
// Env PROBE_WORLD_GAMES=<file>: appends one JSON line per game (home, away club index, scores).
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { seedFromHex, stream } from '@gm/engine-core';
import { generator } from '@gm/people';
import { season } from '@gm/world';
import { field } from '@gm/engine-core';
import { stats } from '@gm/engine-game';
import { CONTENT, NAMES, generation, setup } from '../packages/world/test/fixtures.ts';

const opt: Record<string, string> = {};
for (const r of process.argv.slice(2)) { const [k, v] = r.split('='); opt[k!] = v!; }
const N = Number(opt.games ?? '544');
const procs = Math.max(1, Number(opt.procs ?? '4'));
const seedHex = opt.seed ?? '00000000000000a1';
const levelId = opt.level ?? 'pro';
const ov: Record<string, number> = {};
for (const k of Object.keys(opt)) if (k.includes('.')) ov[k] = Number(opt[k]);

// ---- the world's clubs as engine rosters ----
const s = setup({ seedHex, size: (process.env.SIZE ?? 'standard') as never });
const seed = seedFromHex(s.seedHex);
const built = generation.buildStructures(s, seed, CONTENT);
const levelOf = new Map(built.competitions.map((c) => [c.id, c.level]));
const f = generation.foundPeople(s, seed, CONTENT, built, NAMES);
const byId = new Map(f.people.map((p) => [p.id, p]));
const clubs = built.teams.filter((t) => levelOf.get(t.competitionId) === levelId);
const primary = (p: any): number => {
  const pos = generator.profileOf(p.playing.position); const v: number[] = [];
  for (const [grp, list] of Object.entries(generator.GROUPS)) if ((generator.POSITION_RELEVANCE as any)[pos][grp] === 'p') for (const a of list as string[]) v.push(p.playing.attributes[a]);
  return v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0;
};
const PROFILE = (pos: string): string => generator.profileOf(pos);
// Slot wants by unit, in the tick content's slot order (tick-content OFFENSE_ROLES ... RETURN_ROLES).
const WANT: Record<string, string[][]> = {
  offense: [['OT'], ['IOL'], ['IOL'], ['IOL'], ['OT'], ['QB'], ['RB'], ['WR'], ['WR'], ['TE'], ['WR', 'TE']],
  defense: [['EDGE'], ['DT'], ['DT'], ['EDGE'], ['LB'], ['LB'], ['LB', 'EDGE'], ['CB'], ['CB'], ['S'], ['S']],
  kick: [['LS', 'IOL'], ['IOL'], ['IOL'], ['OT', 'IOL'], ['OT', 'IOL'], ['TE', 'LB'], ['TE', 'LB'], ['LB', 'S', 'RB'], ['LB', 'S', 'RB'], ['P', 'QB'], ['K']],
  return: [['LB', 'S'], ['LB', 'S'], ['LB', 'S'], ['TE', 'LB'], ['TE', 'LB'], ['RB', 'WR'], ['CB', 'S'], ['CB', 'S'], ['WR', 'RB'], ['RB', 'CB'], ['RB', 'WR', 'CB']],
};
const STARTERS: Record<string, number> = { QB: 1, RB: 1, WR: 3, TE: 1, OT: 2, IOL: 3, EDGE: 2, DT: 2, LB: 3, CB: 2, S: 2 };
interface Club { id: number; people: any[]; starterIss: number; unit: Record<string, number> }
const clubData: Club[] = clubs.map((t) => {
  const people = (f.rosters.get(t.id) ?? []).map((id) => byId.get(id)!).filter((p) => p?.playing);
  const byPos: Record<string, number[]> = {};
  for (const p of people) (byPos[PROFILE(p.playing!.position)] ??= []).push(primary(p));
  const st: number[] = [];
  for (const [pos, n] of Object.entries(STARTERS)) st.push(...(byPos[pos] ?? []).sort((a, b) => b - a).slice(0, n));
  const unit: Record<string, number> = {};
  for (const [pos, n] of Object.entries({ ...STARTERS, K: 1, P: 1 })) { const v = (byPos[pos] ?? []).sort((a, b) => b - a).slice(0, n); unit[pos] = v.reduce((a, b) => a + b, 0) / Math.max(1, v.length); }
  return { id: t.id, people, starterIss: st.reduce((a, b) => a + b, 0) / Math.max(1, st.length), unit };
});
function rosterOf(c: Club, side: 0 | 1): any {
  const team = season.placeholderTeam(side, 50, season.UNIT_JERSEYS) as any;
  const units = ['offense', 'defense', 'kick', 'return'];
  for (const unit of units) {
    // Offense and defense take each club's best; kick and return units take the men left after the starters.
    const used = new Set<number>();
    if (unit === 'kick' || unit === 'return') {
      for (const u of ['offense', 'defense']) for (const id of (team.__used?.[u] ?? [])) used.add(id);
    }
    const ids: number[] = team.depth[unit];
    ids.forEach((pid, k) => {
      const wants = WANT[unit]![k]!;
      const pick = c.people.filter((p) => !used.has(p.id) && wants.includes(PROFILE(p.playing.position)))
        .sort((a, b) => (wants.indexOf(PROFILE(a.playing.position)) - wants.indexOf(PROFILE(b.playing.position))) || (primary(b) - primary(a)))[0];
      if (!pick) return;
      used.add(pick.id);
      const sp = team.players.find((p: any) => p.playerId === pid);
      const at: Record<string, number> = {};
      for (const a of Object.keys(sp.attributes)) at[a] = pick.playing.attributes[a] ?? sp.attributes[a];
      // bodies=placeholder keeps the generated grades on the placeholder's 74 in / 220 lb / 4.6 body; bodies=only keeps the
      // placeholder's 50 grades on the generated body and tests (which half carries a difference against the gate).
      if (opt.bodies !== 'only' && opt.bodies !== 'none') sp.attributes = at;
      // Habits (tendencies, e.g. a quarterback's ball_hold) come with the person; habits=off leaves them at 50.
      if (opt.habits !== 'off' && pick.playing.tendencies) sp.tendencies = { ...pick.playing.tendencies };
      // bodyPart=size|tests copies only height and weight, or only the timed tests; bodySlots=<regex> on "<unit>:<i>" limits the body to those slots.
      const bodyHere = opt.bodies !== 'placeholder' && opt.bodies !== 'none' && (!opt.bodySlots || new RegExp(opt.bodySlots).test(`${unit}:${k}`));
      if (bodyHere && opt.bodyPart !== 'tests') { sp.heightIn = pick.playing.heightIn; sp.weightLb = pick.playing.weightLb; }
      if (bodyHere && opt.bodyPart !== 'size' && pick.playing.tests) sp.tests = pick.playing.tests;
    });
    (team.__used ??= {})[unit] = [...used];
  }
  delete team.__used;
  // reset=<unit>:<i>,... [resetAttr=<regex>] puts those slots (those grades) back to the placeholder's 50 everywhere (which unit's generated grades matter).
  if (opt.reset) for (const x of opt.reset.split(',')) { const [u, k] = x.split(':'); const pid = team.depth[u!][Number(k)];
    const sp = team.players.find((p: any) => p.playerId === pid); const only = opt.resetAttr ? new RegExp(opt.resetAttr) : null; for (const a of Object.keys(sp.attributes)) if (!only || only.test(a)) sp.attributes[a] = 50; }
  return team;
}

// DUMP_BODY=1: mean forty, ten split, height and weight by unit slot over all clubs (generated bodies against the placeholder's 4.6 / 220).
if (process.env.DUMP_BODY) {
  for (const unit of ['offense', 'defense']) for (let k = 0; k < 11; k++) { const v = clubData.map((c) => { const t = rosterOf(c, 0); return t.players.find((p: any) => p.playerId === t.depth[unit][k]); });
    const m = (f: (p: any) => number) => (v.reduce((a, p) => a + f(p), 0) / v.length).toFixed(2);
    console.log(`${unit}:${k} ${WANT[unit]![k]!.join('/')} forty ${m((p) => p.tests.fortyS)} ten ${m((p) => p.tests.tenSplitS)} in ${m((p) => p.heightIn)} lb ${m((p) => p.weightLb)}`); }
  process.exit(0);
}
// DUMP_SPREAD=1: across clubs, sd of the unit means the engine's opposed terms read (z units, (iss - 50) / 10): each
// unit's READING mean (play_recognition, processing_speed; tick/opposition.ts), the quarterback's accuracy and the
// defense's coverage grades. How far apart the clubs' defenses are on the grades every quarterback term is read against.
if (process.env.DUMP_SPREAD) {
  const sd = (v: number[]) => { const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); };
  const z = (p: any, attrs: string[]) => attrs.reduce((a, k) => a + ((p.attributes[k] ?? 50) - 50) / 10, 0) / attrs.length;
  const READ = ['play_recognition', 'processing_speed'], COVER = ['man_coverage_off', 'man_coverage_trail', 'zone_coverage', 'pattern_matching', 'backpedal_and_transition', 'break_on_the_ball'];
  const ACC = ['accuracy_short', 'accuracy_intermediate', 'accuracy_deep'];
  const primList = (pos: string): string[] => { const pr = generator.profileOf(pos as never); const v: string[] = []; for (const [g, l] of Object.entries(generator.GROUPS)) if ((generator.POSITION_RELEVANCE as any)[pr][g] === 'p') v.push(...(l as string[])); return v; };
  const prim = (xs: any[], u: string) => xs.reduce((a2: number, p: any, k: number) => a2 + z(p, primList(WANT[u]![k]![0]!)), 0) / xs.length;
  const rows = clubData.map((c) => { const t = rosterOf(c, 0); const ps = (u: string) => t.depth[u].map((id: number) => t.players.find((p: any) => p.playerId === id));
    const off = ps('offense'), def = ps('defense'); const mean = (xs: any[], a: string[]) => xs.reduce((s2, p) => s2 + z(p, a), 0) / xs.length;
    const ALL = Object.keys(def[0].attributes), MENTAL = ['play_recognition', 'processing_speed', 'assignment_discipline', 'composure', 'football_intelligence'];
    return { offRead: mean(off, READ), defRead: mean(def, READ), qbAcc: z(off[5], ACC), qbProc: z(off[5], ['processing_speed']), qbArm: z(off[5], ['arm_strength']), qbRelease: z(off[5], ['release_time']), qbAnt: z(off[5], ['anticipation']), qbCovRead: z(off[5], ['coverage_reading_post_snap']), qbPrimary: z(off[5], primList('QB')), defCover: mean(def.slice(7), COVER),
      defMental: mean(def, MENTAL), defAll: mean(def, ALL), defPrimary: prim(def, 'defense'), offPrimary: prim(off, 'offense'), defPrimRead: (prim(def, 'defense') + mean(def, READ)) / 2 }; });
  if (process.env.DUMP_SPREAD_ROWS) rows.forEach((r, k) => appendFileSync(process.env.DUMP_SPREAD_ROWS!, JSON.stringify({ k, ...r }) + '\n'));
  for (const k of Object.keys(rows[0]!)) console.log(`${k}: club sd ${sd(rows.map((r: any) => r[k])).toFixed(3)} z, mean ${(rows.reduce((a, r: any) => a + r[k], 0) / rows.length).toFixed(3)}`);
  process.exit(0);
}
// DUMP=1: mean of every attribute by unit slot over all clubs (what the engine reads, against the placeholder's 50).
if (process.env.DUMP) {
  const acc: Record<string, Record<string, number[]>> = {};
  for (const c of clubData) { const t = rosterOf(c, 0); for (const unit of ['offense', 'defense', 'kick']) t.depth[unit].forEach((pid: number, k: number) => {
    const sp = t.players.find((p: any) => p.playerId === pid); const key = unit + ':' + k;
    for (const [a, v] of Object.entries(sp.attributes)) ((acc[key] ??= {})[a] ??= []).push(v as number); }); }
  for (const [slot, m] of Object.entries(acc)) console.log(slot, Object.entries(m).map(([a, v]) => [a, v.reduce((x, y) => x + y, 0) / v.length] as const).filter(([, v]) => Math.abs(v - 50) >= 0).sort((x, y) => y[1] - x[1]).map(([a, v]) => `${a} ${v.toFixed(0)}`).join(' '));
  process.exit(0);
}
// ---- the games ----
const core = season.createRealGameCore(levelId === 'pro' ? 'pro_2026' : 'college_2026', { paramOverrides: ov } as any);
const pairing = (i: number): [number, number] => {
  const r = stream(seedFromHex('0000000000005eed'), 'world-team-probe.pair', [i]);
  const h = Math.floor(r.uniform() * clubData.length);
  let a = Math.floor(r.uniform() * (clubData.length - 1)); if (a >= h) a++;
  return [h, a];
};
type Game = { i: number; h: number; a: number; sh: number; sa: number; st?: Record<string, number> };
const sm = stats.createStatsModule({ geometry: field.fieldGeometry(core.rules), params: core.params });
// League totals of one game (both offenses), for the level check against the placeholder gate.
function totals(res: any): Record<string, number> {
  const x: Record<string, number> = {}; let side = 0; const add = (k: string, v = 1) => { x[k] = (x[k] ?? 0) + v; x[k + side] = (x[k + side] ?? 0) + v; };
  res.records.forEach((rec: any, k: number) => { const r: any = sm.playByPlay(rec, res.records[k + 1] ?? null); side = r.offense ?? 0;
    for (const f of r.penalties) add('pen');
    if (r.noPlay || r.playKind !== 'scrimmage' || r.kickKind) return;
    if (r.dropback) { add('db'); if (r.sack) add('sack'); else if (r.scramble) add('scr'); else { add('att'); add('passYd', r.yardsGained ?? 0); if (r.airYd !== null) add('air', r.airYd); const bk = r.airYd === null ? 'n' : r.airYd < 0 ? 0 : r.airYd < 10 ? 1 : r.airYd < 20 ? 2 : 3; add('ab' + bk + '_'); if (r.resultType === 'complete' || r.yardsAfterCatch !== null) { add('cmp'); add('cb' + bk + '_'); } if (r.yardsAfterCatch !== null) add('yac', r.yardsAfterCatch); if (r.interception) add('int'); } }
    else if (r.offenseKind) { add('rush'); add('rushYd', r.yardsGained ?? 0); }
    if (r.fumbleLost) add('fumL'); if (r.touchdown) add('td'); });
  return x;
}
const child = process.env.WORLD_PROBE_CHILD;
let games: Game[] = [];
if (process.env.GAMES_FROM) {
  // Refit saved games (a PROBE_WORLD_GAMES file of the same world) without playing them again.
  games = readFileSync(process.env.GAMES_FROM, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
} else if (!child && procs > 1) {
  // Chunks of at most 20 games, `procs` at a time: one process's heap grows with every game it plays.
  const chunks: [number, number][] = [];
  for (let k = 0; k < N; k += 20) chunks.push([k, Math.min(N, k + 20)]);
  const runChunk = ([lo, hi]: [number, number]) => new Promise<Game[]>((resolve, reject) => {
    const c = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
      { env: { ...process.env, WORLD_PROBE_CHILD: `${lo},${hi}` }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; c.stdout.on('data', (d) => { out += d; });
    c.on('close', (code) => { if (code === 0) resolve(JSON.parse(out)); else reject(new Error(`chunk ${lo} exit ${code}`)); });
  });
  const parts: Game[][] = []; let next = 0;
  await Promise.all(Array.from({ length: procs }, async () => { while (next < chunks.length) { const k = next++; parts[k] = await runChunk(chunks[k]!); } }));
  games = parts.flat();
} else {
  const [i0, i1] = child ? child.split(',').map(Number) as [number, number] : [0, N];
  for (let i = i0; i < i1; i++) {
    const [h, a] = pairing(i);
    const gseed = (0x5000 + i * 7919).toString(16).padStart(16, '0');
    const inp = { ...core.input(i, gseed), teams: [rosterOf(clubData[h]!, 0), rosterOf(clubData[a]!, 1)] } as any;
    const res: any = core.simulate(inp);
    const sc = res.final.score;
    games.push({ i, h, a, sh: sc[0], sa: sc[1], st: totals(res) });
  }
  if (child) { process.stdout.write(JSON.stringify(games)); process.exit(0); }
}
if (process.env.PROBE_WORLD_GAMES && !process.env.GAMES_FROM) for (const g of games) appendFileSync(process.env.PROBE_WORLD_GAMES, JSON.stringify({ ...g, ih: clubData[g.h]!.starterIss, ia: clubData[g.a]!.starterIss }) + '\n');

// ---- the fit: margin = home + r_h - r_a, sum of r = 0 (normal equations, Gauss-Jordan) ----
const T = clubData.length, P = T + 1;
const rowOf = (g: Game): number[] => { const x = new Array(P).fill(0); x[0] = 1; x[1 + g.h] = 1; x[1 + g.a] = -1; return x; };
// Normal equations with a sum-to-zero penalty on the ratings.
const M = Array.from({ length: P }, () => new Array(P).fill(0)), y2 = new Array(P).fill(0);
for (const g of games) { const x = rowOf(g), y = g.sh - g.sa; for (let r = 0; r < P; r++) { y2[r] += x[r]! * y; for (let c = 0; c < P; c++) M[r]![c] += x[r]! * x[c]!; } }
for (let r = 1; r < P; r++) for (let c = 1; c < P; c++) M[r]![c] += 1;
const inv = (m: number[][]): number[][] => { const n = m.length; const a = m.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r; [a[c], a[p]] = [a[p]!, a[c]!]; const d = a[c]![c]!; for (let j = 0; j < 2 * n; j++) a[c]![j]! /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const k = a[r]![c]!; for (let j = 0; j < 2 * n; j++) a[r]![j]! -= k * a[c]![j]!; } }
  return a.map((row) => row.slice(n)); };
const Mi = inv(M);
const beta = Mi.map((row) => row.reduce((s2, v, j) => s2 + v * y2[j]!, 0));
let rss = 0; for (const g of games) { const x = rowOf(g); rss += (g.sh - g.sa - x.reduce((s2, v, j) => s2 + v * beta[j]!, 0)) ** 2; }
const sigma2 = rss / Math.max(1, games.length - T);
const r = beta.slice(1), rm = r.reduce((a2, b2) => a2 + b2, 0) / T;
const varR = r.reduce((a2, b2) => a2 + (b2 - rm) ** 2, 0) / (T - 1);
const seVar = sigma2 * Mi.slice(1).reduce((a2, row, k) => a2 + row[k + 1]!, 0) / T;
const trueSd = Math.sqrt(Math.max(0, varR - seVar));
const iss = clubData.map((c) => c.starterIss), im = iss.reduce((a2, b2) => a2 + b2, 0) / T;
const issSd = Math.sqrt(iss.reduce((a2, b2) => a2 + (b2 - im) ** 2, 0) / (T - 1));
const cov = iss.reduce((a2, v, k) => a2 + (v - im) * (r[k]! - rm), 0) / (T - 1);
const margins = games.map((g) => g.sh - g.sa), mm = margins.reduce((a2, b2) => a2 + b2, 0) / games.length;
const msd = Math.sqrt(margins.reduce((a2, b2) => a2 + (b2 - mm) ** 2, 0) / games.length);
const pts = games.reduce((a2, g) => a2 + g.sh + g.sa, 0) / (2 * games.length);
const mabs = margins.reduce((a2, b2) => a2 + Math.abs(b2), 0) / games.length;
console.log(`${levelId} world ${seedHex}: ${T} clubs, ${games.length} games (${(2 * games.length / T).toFixed(1)} a club), points ${pts.toFixed(2)}, home margin ${mm.toFixed(2)} sd ${msd.toFixed(2)}, mean |margin| ${mabs.toFixed(2)}`);
{ const t: Record<string, number> = {}; for (const g of games) for (const [k, v] of Object.entries(g.st ?? {})) t[k] = (t[k] ?? 0) + v; const G = 2 * games.length;
  if (t.att) console.log(`  per team-game: cmp% ${(100 * t.cmp! / t.att).toFixed(1)} y/a ${(t.passYd! / t.att).toFixed(2)} air ${(t.air! / t.att).toFixed(1)} yac/cmp ${(t.yac! / t.cmp!).toFixed(2)} sack% ${(100 * (t.sack ?? 0) / t.db!).toFixed(1)} int% ${(100 * (t.int ?? 0) / t.att).toFixed(2)} db ${(t.db! / G).toFixed(1)} rush ${(t.rush! / G).toFixed(1)} ypc ${(t.rushYd! / t.rush!).toFixed(2)} fumL ${((t.fumL ?? 0) / G).toFixed(2)} td ${((t.td ?? 0) / G).toFixed(2)} pen ${((t.pen ?? 0) / G).toFixed(1)}`); }
console.log(`  home edge ${beta[0]!.toFixed(2)}; one-game noise ${Math.sqrt(sigma2).toFixed(2)}; rating sd raw ${Math.sqrt(varR).toFixed(2)}, sampling ${Math.sqrt(seVar).toFixed(2)}, TRUE team sd ${trueSd.toFixed(2)} (real pro 4.0 to 4.7)`);
if (process.env.PROBE_CLUBS) for (let k = 0; k < T; k++) appendFileSync(process.env.PROBE_CLUBS, JSON.stringify({ k, rating: r[k], iss: clubData[k]!.starterIss, unit: clubData[k]!.unit }) + '\n');
console.log(`  starter primary technique: mean ${im.toFixed(2)} sd ${issSd.toFixed(2)}; rating per ISS ${(cov / (issSd * issSd)).toFixed(2)}, correlation ${(cov / (issSd * Math.sqrt(varR))).toFixed(2)}`);
// ---- offense and defense ratings: points scored = mu + home + off_o - def_d (sums zero), compared with the real
// split-half team-season spreads (nflverse 2018-24: points for 3.60, points against 2.25; margins.md section 19) ----
{
  const P2 = 2 + 2 * T, M2 = Array.from({ length: P2 }, () => new Array(P2).fill(0)), y3 = new Array(P2).fill(0);
  const obs: [number[], number][] = [];
  for (const g of games) for (const [o, d, sc, hm] of [[g.h, g.a, g.sh, 1], [g.a, g.h, g.sa, 0]] as const) {
    const x = new Array(P2).fill(0); x[0] = 1; x[1] = hm; x[2 + o] = 1; x[2 + T + d] = -1; obs.push([x, sc]);
  }
  for (const [x, y] of obs) for (let r2 = 0; r2 < P2; r2++) { y3[r2] += x[r2]! * y; for (let c = 0; c < P2; c++) M2[r2]![c] += x[r2]! * x[c]!; }
  for (const lo of [2, 2 + T]) for (let r2 = lo; r2 < lo + T; r2++) for (let c = lo; c < lo + T; c++) M2[r2]![c] += 1;
  const Mi2 = inv(M2), b2 = Mi2.map((row) => row.reduce((s2, v, j) => s2 + v * y3[j]!, 0));
  let rss2 = 0; for (const [x, y] of obs) rss2 += (y - x.reduce((s2, v, j) => s2 + v * b2[j]!, 0)) ** 2;
  const s22 = rss2 / Math.max(1, obs.length - P2);
  const part = (lo: number): string => {
    const v = b2.slice(lo, lo + T), m = v.reduce((a2, b3) => a2 + b3, 0) / T, raw = v.reduce((a2, b3) => a2 + (b3 - m) ** 2, 0) / (T - 1);
    let se = 0; for (let k = lo; k < lo + T; k++) se += s22 * Mi2[k]![k]!; se /= T;
    return `${Math.sqrt(Math.max(0, raw - se)).toFixed(2)} (raw ${Math.sqrt(raw).toFixed(2)})`;
  };
  console.log(`  TRUE offense sd ${part(2)} (real points for 3.60), TRUE defense sd ${part(2 + T)} (real points against 2.25)`);
}
