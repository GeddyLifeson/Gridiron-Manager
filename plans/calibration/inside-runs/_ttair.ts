import { season } from '@gm/world';
// per-concept timing: throws by read index, mean read start ticks, release; N games, OFF offset
const [rules = 'pro_2026', n = '8'] = process.argv.slice(2);
const core = season.createRealGameCore(rules, {} as any); const lvl = rules.split('_')[0]!;
const G = globalThis as any; G.__gmFull = true; if (process.env.OVR) G.__ovr = JSON.parse(process.env.OVR); const OFF = Number(process.env.OFF ?? 0);
const K: Record<string, any> = {};
for (let i = 0; i < Number(n); i++) {
  const A = season.placeholderTeam(0, 50, season.UNIT_JERSEYS, 'profile', lvl) as any, B = season.placeholderTeam(1, 50, season.UNIT_JERSEYS, 'profile', lvl) as any;
  const byNum = new Map<number, any>(); G.__gmTap = (r: any) => byNum.set(r.truth.playNumber, r);
  const res: any = core.simulate({ ...core.input(i + OFF, (0x3000 + (i + OFF) * 7919).toString(16).padStart(16, '0')), teams: [A, B] } as any);
  for (const rec of res.records) { const c = rec.calls?.snapping; if (!c || rec.final.noPlay) continue; const r = byNum.get(rec.situation.playNumber); if (!r) continue;
    const q = r.explain.modules[0].rows[0]?.record; if (!q || !q.readTicks) continue;
    const k = (K[c.playContentId] ??= { n: 0, rel: [], ri: {}, rt: [], sack: 0, set: [], yds: 0, att: 0, cmp: 0 });
    k.n++; k.set.push(q.tSetS ?? NaN); q.readTicks.forEach((t: number, j: number) => { (k.rt[j] ??= []).push(t / 10); });
    const rel = r.truth.events.find((e: any) => e.type === 'pass_release'); if (rel) { k.rel.push(rel.t); (k.air ??= []).push(rel.airYd); }
    const ri = q.throwRecord ? (q.throwRecord.hot ? 'hot' : String(q.throwRecord.readIndex)) : 'none'; k.ri[ri] = (k.ri[ri] ?? 0) + 1;
    const rt = rec.final.resultType; if (rt === 'sack') k.sack++; if (rt === 'pass_complete' || rt === 'pass_incomplete' || rt === 'interception') { k.att++; if (rt === 'pass_complete') k.cmp++; k.yds += rec.final.yardsGained ?? 0; }
  } }
const avg = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
for (const [k,v] of Object.entries(K) as any) if (v.air?.length>10) console.log(k.padEnd(26), v.air.length, "air", avg(v.air).toFixed(1), "median", v.air.sort((a:number,b:number)=>a-b)[v.air.length>>1]);
