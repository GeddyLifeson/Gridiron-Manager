// Skill gap probe: real tick-engine games between placeholder rosters of unequal skill. Prints the mean margin
// (team A minus team B, sides alternated so the home edge cancels) and, with detail=1, each offense's rates.
// Usage: npx tsx scripts/skill-gap-probe.ts <ruleSetId> <issA> <issB> <games> [detail=1] [label=text] [bodies=profile [bodySlots=<regex>] [bodyPart=size|tests]]
//   attr=<regex>   only the matching attributes take issA and issB; the rest sit at base (default 50)
//   not=<regex>    every attribute takes issA and issB except the matching ones, which sit at base
//   base=<iss>     the level of the attributes held equal
//   hold=<A>,<B>   each quarterback's ball-holding habit (tendency ball_hold, 0-100, absent 50)
//   slot=<unit>:<i>  attr= applies only to these team slots, comma separated (offense:5 is the quarterback)
//   <param>=<n>    any name with a dot is a parameter override, for example contest.passBlock.skillGain=0.1
//   procs=<n>     split the games over n child processes (same seeds as one process, so results are identical)
// Env PROBE_GAMES=<file>: appends one JSON line per game (margin, points, scrimmage yards, turnovers, third downs, drives with
//   start, deepest point, touchdown, field goal) for research/tuning/fit-tools/simfit.py and drives.py.
// Air yards by band (behind, 0-9, 10-19, 20+) print as ab:/abC: keys; rd:/j: keys appear only with the trace hooks in
//   research/tuning/trace-tools/qb-read-judge-trace-hooks.patch applied (never commit the hooks).
// One game has a margin sd near 17, so 16 games resolve about 4 points. Use 100 or more to rank small effects.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { season } from '@gm/world';
import { field } from '@gm/engine-core';
import { stats } from '@gm/engine-game';
const [rulesId = 'pro_2026', a = '50', b = '50', n = '8', ...rest] = process.argv.slice(2);
const opt: Record<string, string> = {};
for (const r of rest) { const [k, v] = r.split('='); opt[k!] = v!; }
const ov: Record<string, number> = {};
for (const k of Object.keys(opt)) if (k.includes('.')) ov[k] = Number(opt[k]);
const core = season.createRealGameCore(rulesId, { paramOverrides: ov } as any);
const sm = stats.createStatsModule({ geometry: field.fieldGeometry(core.rules), params: core.params });
const T: Record<string, number>[] = [{}, {}];
const RQ: any[] = []; (globalThis as any).__gmRead = (...a: any[]) => RQ.push(a);
const JQ: any[] = []; (globalThis as any).__gmJudge = (...a: any[]) => JQ.push(a);
const add = (t: number, k: string, v = 1) => { T[t]![k] = (T[t]![k] ?? 0) + v; };
const only = opt.attr ? new RegExp(opt.attr) : null;
const not = opt.not ? new RegExp(opt.not) : null;
const base = Number(opt.base ?? '50');
function team(side: 0 | 1, iss: number) {
  const t = season.placeholderTeam(side, only ? base : iss, season.UNIT_JERSEYS, opt.bodies === 'profile' ? 'profile' : 'flat') as any;
  // bodySlots=<regex> (with bodies=profile): only slots whose profile position matches (OT, IOL, EDGE, DT, RB, ...) keep their
  // profile body; bodyPart=size|tests keeps only that half of it. The rest go back to the flat body.
  if (opt.bodies === 'profile' && (opt.bodySlots || opt.bodyPart)) {
    const flat = season.placeholderTeam(side, only ? base : iss, season.UNIT_JERSEYS, 'flat') as any;
    const re = opt.bodySlots ? new RegExp(opt.bodySlots) : null;
    // Same as PLACEHOLDER_SLOT_PROFILE in packages/world/src/season/real-game.ts (not exported from the barrel).
    const prof: Record<string, string[]> = {
      offense: ['OT', 'IOL', 'IOL', 'IOL', 'OT', 'QB', 'RB', 'WR', 'WR', 'TE', 'WR'],
      defense: ['EDGE', 'DT', 'DT', 'EDGE', 'LB', 'LB', 'LB', 'CB', 'CB', 'S', 'S'],
      kick: ['LS', 'IOL', 'IOL', 'OT', 'OT', 'TE', 'TE', 'LB', 'LB', 'P', 'K'],
      return: ['LB', 'LB', 'LB', 'TE', 'TE', 'RB', 'CB', 'CB', 'WR', 'RB', 'RB'],
    };
    for (const unit of Object.keys(t.depth)) t.depth[unit].forEach((id: number, i: number) => {
      const p = t.players.find((x: any) => x.playerId === id), f = flat.players.find((x: any) => x.playerId === id);
      const keep = !re || re.test(prof[unit]![i]!);
      if (!keep || opt.bodyPart === 'tests') { p.heightIn = f.heightIn; p.weightLb = f.weightLb; }
      if (!keep || opt.bodyPart === 'size') p.tests = f.tests;
    });
  }
  // slot=<unit>:<index>[,...] limits attr= to those team slots (offense:5 is the quarterback, kick:10 the kicker).
  const slots = opt.slot ? new Set(opt.slot.split(',').map((x) => { const [u, k] = x.split(':'); return t.depth[u!]![Number(k)]; })) : null;
  if (only) for (const p of t.players) for (const k of Object.keys(p.attributes)) if (only.test(k) && (!opt.pos || new RegExp(opt.pos).test(p.position)) && (!slots || slots.has(p.playerId))) p.attributes[k] = iss;
  if (not) for (const p of t.players) for (const k of Object.keys(p.attributes)) if (not.test(k)) p.attributes[k] = base;
  return t;
}
let sumM = 0, sumM2 = 0, pa = 0, pb = 0, wins = 0;
const N = Number(n);
const procs = Math.max(1, Number(opt.procs ?? '1'));
const child = process.env.SKILL_PROBE_CHILD;
const [i0, i1] = child ? child.split(',').map(Number) as [number, number] : [0, procs > 1 ? 0 : N];
if (!child && procs > 1) {
  const per = Math.ceil(N / procs);
  const parts = await Promise.all(Array.from({ length: procs }, (_, k) => new Promise<any>((resolve, reject) => {
    const c = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
      { env: { ...process.env, SKILL_PROBE_CHILD: `${k * per},${Math.min(N, (k + 1) * per)}` }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; c.stdout.on('data', (d) => { out += d; });
    c.on('close', (code) => { if (code === 0) resolve(JSON.parse(out)); else reject(new Error(`child ${k} exit ${code}`)); });
  })));
  for (const part of parts) {
    sumM += part.sumM; sumM2 += part.sumM2; pa += part.pa; pb += part.pb; wins += part.wins;
    for (const t of [0, 1]) for (const k of Object.keys(part.T[t])) add(t, k, part.T[t][k]);
  }
}
for (let i = i0; i < i1; i++) {
  const seed = (0x3000 + i * 7919).toString(16).padStart(16, '0');
  // alternate home side so home edge cancels
  const flip = i % 2 === 1;
  const A = team(flip ? 1 : 0, Number(a)), B = team(flip ? 0 : 1, Number(b));
  // hold=<A>,<B>: each quarterback's ball-holding habit (tendency ball_hold, 0-100; absent = 50).
  if (opt.hold) { const [ha, hb] = opt.hold.split(',').map(Number); for (const [tm, h] of [[A, ha], [B, hb]] as const) tm.players.find((x: any) => x.playerId === tm.depth.offense[5]).tendencies = { ball_hold: h }; }
  const inp = { ...core.input(i, seed), teams: flip ? [B, A] : [A, B] } as any;
  const res: any = core.simulate(inp);
  const sc = res.final?.score ?? res.score ?? res.result?.score;
  if (!sc) { console.log(Object.keys(res)); process.exit(1); }
  // Contest outcomes straight from the truth events, by the team of the man with the ball (or the passer, or the
  // intended receiver): the player-level response each contest gives, to set beside real player rates.
  const teamOf = (id: number | null | undefined): number => id == null ? -1 : ((Math.floor(id / 1000) - 1 === 0) !== flip ? 0 : 1);
  for (const [id, kind, hot, ri, n, dep, ts, ph] of RQ) { const t = teamOf(id); const k = kind !== 'pass' ? kind : hot ? 'hot' : ri === n - 1 ? 'chk' : 'r' + Math.min(ri, 3); add(t, 'rd:' + k); add(t, 'rdDep:' + k, dep); add(t, 'rdT:' + k, ts); add(t, 'rdP:' + k, ph); } RQ.length = 0;
  for (const [id, ri, air, sep, ph, dv, okI] of JQ) { const t = teamOf(id); const b = (ri === 0 ? 'f' : 'l') + (air < 10 ? 's' : air < 20 ? 'm' : 'd'); add(t, 'jN:' + b); add(t, 'jSep:' + b, Math.min(sep, 15)); add(t, 'jP:' + b, ph); add(t, 'jDv:' + b, dv); if (dv >= 0 && okI) add(t, 'jOk:' + b); } JQ.length = 0;
  for (const rec of res.records) for (const e of rec.truth?.events ?? []) {
    if (e.type === 'tackle_attempt') add(teamOf(e.carrierId), 'ev:tk:' + e.outcome);
    else if (e.type === 'catch_point' && e.intendedId != null) { add(teamOf(e.intendedId), 'ev:cp:' + e.outcome); if (e.contested) add(teamOf(e.intendedId), 'ev:cp:contested'); }
    else if (e.type === 'pressure') add(teamOf(e.passerId), 'ev:pr:' + e.kind);
    else if (e.type === 'contest' && String(e.contest).startsWith('move.')) add(teamOf(e.winnerId), 'ev:move:' + (teamOf(e.winnerId) === teamOf(e.loserId) ? 'x' : 'w'));
    else if (e.type === 'contest') add(teamOf(e.winnerId), 'ev:' + e.contest + ':won');
    else if (e.type === 'detail' && String(e.code).startsWith('presnap.') && /check|disguise|misread/.test(String(e.code))) add(0, 'ev:' + e.code);
    else if (e.type === 'detail' && (String(e.code).startsWith('protection.') || String(e.code).startsWith('presnap.protection_'))) add(0, 'ev:' + e.code);
    else if (e.type === 'fumble') add(teamOf(e.playerId ?? e.carrierId), 'ev:fumble');
    else if (e.type === 'detail' && /^qb\.(mesh|handoff)\./.test(String(e.code))) add(0, 'ev:' + e.code + ':' + e.value);
  }
  const gy = [0, 0], gt = [0, 0], gp = [0, 0];
  // Margin (A minus B) at the first snap of each period, and scrimmage plays per team by period: game-script check.
  const qm: number[] = [], qp: number[][] = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]];
  const dr: Record<string, { t: number; start: number; min: number; td: number; fg: number }> = {}; const g3 = [0, 0], g3c = [0, 0];
  res.records.forEach((rec: any, k: number) => {
    const r: any = sm.playByPlay(rec, res.records[k + 1] ?? null);
    const offA = (r.offense === 0) !== flip; const t = offA ? 0 : 1;
    for (const f of r.penalties) add(((f.side === 0) !== flip) ? 0 : 1, 'pen');
    for (const f of r.penalties) add(((f.side === 0) !== flip) ? 0 : 1, 'penYd', f.yards);
    { const per = Math.min(5, r.period ?? 1); const mA = offA ? r.scoreOffense - r.scoreDefense : r.scoreDefense - r.scoreOffense; while (qm.length < per - 1) qm.push(mA); if (r.playKind === 'scrimmage' && !r.kickKind && !r.noPlay) qp[t]![per - 1]!++; }
    if (r.noPlay) { add(t, 'noPlay'); return; }
    add(t, 'kind:' + r.playKind + ':' + r.resultType);
    // Returns, by the returning side (the kicking play's defense): count and yards per punt and kickoff return.
    if (r.textKey === 'pbp.punt_returned' || r.textKey === 'pbp.kickoff_returned') {
      const k = r.textKey === 'pbp.punt_returned' ? 'pr' : 'kr';
      add(1 - t, 'ret:' + k + ':n'); add(1 - t, 'ret:' + k + ':yd', Number(r.textParams.returnYards) || 0);
    }
    // Two-point tries and short yardage (3rd/4th down, 1 to 3 whole yards to go): attempts and conversions by run or pass,
    // and the called play kind on 1 to 2 yards, for the conversion curve (facts F-measured-rate-0490..0505).
    if (r.playKind === 'try' && r.kickKind === null) { const k = r.dropback ? 'pass' : 'run'; add(t, 'tp:' + k + ':n'); if (r.resultType === 'try_good') add(t, 'tp:' + k + ':c'); return; }
    if (r.playKind === 'scrimmage' && !r.kickKind && (r.down === 3 || r.down === 4) && r.distanceYd !== null && r.offenseKind !== 'kneel' && r.offenseKind !== 'spike') {
      // PROBE_TOGO=round bins by the nearest yard (inches count as 1); the default is the calibration measure's ceiling.
      const y = process.env.PROBE_TOGO === 'round' ? Math.max(1, Math.round(r.distanceYd)) : Math.max(1, Math.ceil(r.distanceYd - 1e-9));
      if (y <= 3) { const k = r.dropback ? 'pass' : 'run'; const c = r.firstDown || r.touchdown ? 1 : 0;
        add(t, `sy:${r.down}:${y}:${k}:n`); add(t, `sy:${r.down}:${y}:${k}:c`, c); add(t, `sy:${r.down}:${y}:${k}:yd`, r.yardsGained ?? 0);
        if (y <= 2) { add(t, `syk:${r.offenseKind}:${k}:n`); add(t, `syk:${r.offenseKind}:${k}:c`, c); if (k === 'run') { const bx = (r.boxCount ?? 7) >= 8 ? 'heavy' : 'light'; add(t, `syb:${bx}:n`); add(t, `syb:${bx}:c`, c); add(t, `syb:${bx}:yd`, r.yardsGained ?? 0); } } }
    }
    if (r.playKind !== 'scrimmage') return;
    add(t, 'plays');
    // pass+run snaps the way F-measured-rate-0013 counts them (no punts, field goals, kneels or spikes; no-plays never reach here)
    if (!r.kickKind && r.offenseKind !== 'kneel' && r.offenseKind !== 'spike') add(t, 'passRun');
    if (!r.kickKind && (r.dropback || r.offenseKind)) { gy[t] += r.yardsGained ?? 0; gp[t]!++; }
    if (r.interception || r.fumbleLost) gt[t]!++;
    const dk = String(r.driveNumber); const d = dr[dk] ??= { t, start: r.yardsToGoalYd, min: r.yardsToGoalYd, td: 0, fg: 0 };
    if (r.yardsToGoalYd < d.min) d.min = r.yardsToGoalYd; if (r.touchdown && !r.interception && !r.fumbleLost) d.td = 1; if (r.resultType === 'field_goal_good') d.fg = 1;
    if (r.down === 3 && !r.kickKind) { g3[t]!++; if (r.firstDown || r.touchdown) g3c[t]!++; }
    if (r.dropback) { add(t, 'db'); if (r.sack) add(t, 'sack'); else if (r.scramble) add(t, 'scr'); else { add(t, 'att'); add(t, 'passYd', r.yardsGained); if (r.airYd !== null) { const ab = r.airYd < 0 ? 'b' : r.airYd < 10 ? 's' : r.airYd < 20 ? 'm' : 'd'; add(t, 'ab:' + ab); if (r.resultType === 'complete' || r.yardsAfterCatch !== null) add(t, 'abC:' + ab); add(t, 'air', r.airYd); const cmpd = r.resultType === 'complete' || r.yardsAfterCatch !== null; const sk = r.offenseKind === 'screen' ? 'scr' : 'oth'; add(t, 'bl:' + sk + ':att'); if (cmpd) add(t, 'bl:' + sk + ':cmp'); if (r.airYd < 0) { add(t, 'bl:' + sk + ':b'); if (cmpd) add(t, 'bl:' + sk + ':bC'); add(t, 'bl:' + sk + ':bYd', r.yardsGained); } const st = r.scoreOffense - r.scoreDefense <= -9 ? 'down9' : r.scoreOffense - r.scoreDefense >= 9 ? 'up9' : 'close'; add(t, 'airN:' + st); add(t, 'air:' + st, r.airYd); add(t, 'airN:' + (r.pressure ? 'pr' : 'cl')); add(t, 'air:' + (r.pressure ? 'pr' : 'cl'), r.airYd); } if (r.resultType === 'complete' || r.yardsAfterCatch !== null) add(t, 'cmp'); } if (r.interception) add(t, 'int'); if (r.pressure) add(t, 'press'); }
    else if (r.offenseKind && !r.kickKind) { add(t, 'rush'); add(t, 'rushYd', r.yardsGained); if (r.yardsGained >= 10) add(t, 'r10'); if (r.yardsGained <= 0) add(t, 'stuff'); if (opt.byplay) { const pc = rec.calls?.snapping?.playContentId ?? '?'; add(t, 'rp:' + pc + ':n'); add(t, 'rp:' + pc + ':yd', r.yardsGained); if (r.yardsGained >= 10) add(t, 'rp:' + pc + ':10'); } const m = r.scoreOffense - r.scoreDefense; for (const k of [m <= -9 ? 'down9' : m >= 9 ? 'up9' : 'close', r.yardsToGoalYd <= 10 ? 'in10' : 'open', r.distanceYd <= 2 ? 'short' : 'long', 'box' + Math.min(8, Math.max(6, r.boxCount ?? 7))]) { add(t, 'runN:' + k); add(t, 'run:' + k, r.yardsGained); if (r.yardsGained <= 0) add(t, 'runS:' + k); } }
    if (r.kickKind) add(t, 'kick:' + r.kickKind);
    if (r.fumbleLost) add(t, 'fumL'); if (r.touchdown) add(t, 'td'); if (r.firstDown) add(t, 'fd');
  });
  const sa = flip ? sc[1] : sc[0], sb = flip ? sc[0] : sc[1];
  if (process.env.PROBE_GAMES) appendFileSync(process.env.PROBE_GAMES, JSON.stringify({ i, m: sa - sb, pts: [sa, sb], yd: gy, to: gt, pl: gp, d3: g3, c3: g3c, dr: Object.values(dr), qm, qp }) + '\n');
  sumM += sa - sb; sumM2 += (sa - sb) ** 2; pa += sa; pb += sb; if (sa > sb) wins++;
}
if (child) { process.stdout.write(JSON.stringify({ sumM, sumM2, pa, pb, wins, T })); process.exit(0); }
const mean = sumM / N, sd = Math.sqrt(Math.max(0, sumM2 / N - mean * mean));
console.log(`${rulesId} ${a} v ${b} ${opt.label ?? opt.attr ?? 'all'} ${opt.pos ?? ''} n=${N}: margin ${mean.toFixed(1)} (sd ${sd.toFixed(1)}, se ${(sd / Math.sqrt(N)).toFixed(1)}) pts ${(pa / N).toFixed(1)}-${(pb / N).toFixed(1)} winA ${(wins / N).toFixed(2)}`);

if (opt.detail) for (const t of [0, 1]) { const x = T[t]!; const g = (k: string) => x[k] ?? 0;
  console.log(`  ${t === 0 ? 'A' : 'B'} run by state (ypc stuff% n/gm): ` + ['close', 'up9', 'down9', 'in10', 'open', 'short', 'long', 'box6', 'box7', 'box8'].map((k) => `${k} ${(g('run:' + k) / Math.max(1, g('runN:' + k))).toFixed(2)} ${(100 * g('runS:' + k) / Math.max(1, g('runN:' + k))).toFixed(0)}% ${(g('runN:' + k) / N).toFixed(1)}`).join(', '));
  console.log(`  ${t === 0 ? 'A' : 'B'} air by state: ` + ['close', 'up9', 'down9', 'cl', 'pr'].map((k) => `${k} ${(g('air:' + k) / Math.max(1, g('airN:' + k))).toFixed(1)} (n ${(g('airN:' + k) / N).toFixed(1)}/gm)`).join(', '));
  console.log(`  ${t === 0 ? 'A' : 'B'} off/gm: plays ${(g('plays') / N).toFixed(1)} (pass+run ${(g('passRun') / N).toFixed(1)}) db ${(g('db') / N).toFixed(1)} cmp% ${(100 * g('cmp') / g('att')).toFixed(1)} y/a ${(g('passYd') / g('att')).toFixed(2)} air ${(g('air') / g('att')).toFixed(1)} sack% ${(100 * g('sack') / g('db')).toFixed(1)} press% ${(100 * g('press') / g('db')).toFixed(1)} int% ${(100 * g('int') / g('att')).toFixed(1)} scr% ${(100 * g('scr') / g('db')).toFixed(1)} | rush ${(g('rush') / N).toFixed(1)} ypc ${(g('rushYd') / g('rush')).toFixed(2)} r10% ${(100 * g('r10') / g('rush')).toFixed(1)} stuff% ${(100 * g('stuff') / g('rush')).toFixed(1)} | fumL ${(g('fumL') / N).toFixed(2)} td ${(g('td') / N).toFixed(2)} fd ${(g('fd') / N).toFixed(1)} pen ${(g('pen') / N).toFixed(1)} penYd ${(g('penYd') / N).toFixed(0)} noPlay ${(g('noPlay') / N).toFixed(1)}`);
  const tk = g('ev:tk:made') + g('ev:tk:broken') + g('ev:tk:missed'), cc = g('ev:cp:catch') + g('ev:cp:drop');
  const cp = Object.keys(x).filter((k) => k.startsWith('ev:cp:') && k !== 'ev:cp:contested').reduce((a, k) => a + x[k]!, 0);
  console.log(`   as ball side: tackled ${(100 * g('ev:tk:made') / tk).toFixed(1)}% of ${(tk / N).toFixed(1)} attempts (broken ${(100 * g('ev:tk:broken') / tk).toFixed(1)}, missed ${(100 * g('ev:tk:missed') / tk).toFixed(1)}) | catch points ${(cp / N).toFixed(1)}: caught ${(100 * g('ev:cp:catch') / cp).toFixed(1)}% drop ${(100 * g('ev:cp:drop') / cc).toFixed(1)}% of hands-on, breakup ${(100 * g('ev:cp:breakup') / cp).toFixed(1)}% int ${(100 * g('ev:cp:interception') / cp).toFixed(1)}% uncatchable ${(100 * g('ev:cp:uncatchable') / cp).toFixed(1)}% grounded ${(100 * g('ev:cp:grounded') / cp).toFixed(1)}% contested ${(100 * g('ev:cp:contested') / cp).toFixed(1)}%`);
  { const at = g('att'), pc = (n: number, d: number) => (100 * n / Math.max(1, d)).toFixed(1);
    console.log(`   behind line: share ${pc(g('bl:scr:b') + g('bl:oth:b'), at)}% cmp ${pc(g('bl:scr:bC') + g('bl:oth:bC'), g('bl:scr:b') + g('bl:oth:b'))}% | screens ${pc(g('bl:scr:att'), at)}% of att, cmp ${pc(g('bl:scr:cmp'), g('bl:scr:att'))}%, behind ${pc(g('bl:scr:b'), g('bl:scr:att'))}% of them, y/a behind ${(g('bl:scr:bYd') / Math.max(1, g('bl:scr:b'))).toFixed(2)} | other behind ${pc(g('bl:oth:b'), at)}% of att, cmp ${pc(g('bl:oth:bC'), g('bl:oth:b'))}%, y/a ${(g('bl:oth:bYd') / Math.max(1, g('bl:oth:b'))).toFixed(2)}`); }
  { const pc = (c: number, n: number) => n ? `${(100 * c / n).toFixed(0)}% (${(n / N).toFixed(2)}/gm)` : '-';
    const sy = (d: number, y: number, k: string) => pc(g(`sy:${d}:${y}:${k}:c`), g(`sy:${d}:${y}:${k}:n`));
    const both = (d: number, y: number) => pc(g(`sy:${d}:${y}:run:c`) + g(`sy:${d}:${y}:pass:c`), g(`sy:${d}:${y}:run:n`) + g(`sy:${d}:${y}:pass:n`));
    console.log(`   short yardage: ` + [3, 4].map((d) => [1, 2, 3].map((y) => `${d}&${y} ${both(d, y)} run ${sy(d, y, 'run')} pass ${sy(d, y, 'pass')}`).join('; ')).join(' | ') + ` | two-point run ${pc(g('tp:run:c'), g('tp:run:n'))} pass ${pc(g('tp:pass:c'), g('tp:pass:n'))}`); }
  console.log(`   returns: punt ${(g('ret:pr:n') / N).toFixed(2)}/gm at ${(g('ret:pr:yd') / g('ret:pr:n')).toFixed(2)} yd, kickoff ${(g('ret:kr:n') / N).toFixed(2)}/gm at ${(g('ret:kr:yd') / g('ret:kr:n')).toFixed(2)} yd`);
  console.log('   ' + Object.keys(x).filter((k) => k.includes(':')).sort().map((k) => `${k} ${(x[k]! / N).toFixed(2)}`).join(', '));
}
