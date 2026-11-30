// Fouls in the seat's week-1 staff-run game, by side, foul and phase (illegal formations name the man and his number).
// Usage: npx tsx scripts/seat-foul-probe.ts [worlds] [seedHex] [chart|staff]. Found the kicker wearing 91 (2026-11-30).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, seatDepthOf } from '../packages/app-services/src/play/index.ts';
import { appWorldContent } from '../packages/app-services/src/newgame/content.ts';
import { worldLogInput } from '../packages/app-services/src/newgame/event-types.ts';
const read = (...p: string[]): any => JSON.parse(readFileSync(join(process.cwd(), ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const n = Number(process.argv[2] ?? 4), seed0 = process.argv[3] ?? '00000000beef0000', mode = process.argv[4] ?? 'chart';
const tot: Record<string, number> = {};
let shown = false;
for (let k = 0; k < n; k++) {
  const seedHex = seed0.slice(0, 14) + k.toString(16).padStart(2, '0');
  const app = appWorldContent();
  const setup = generation.createSetup({ seedHex, size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
  const w = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
  const seat = w.teams.find((t) => turnover.levelOfTeam(w, t.id) === 'pro')!.id;
  const y = CareerYear.start({ world: w, content: CONTENT, seatTeamId: seat, games: () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 }) });
  const sp: any = y.season;
  if (mode === 'chart') sp.setDepthChart(seatDepthOf(w, seat)); else sp.seatMods = () => null;
  while (sp.nextSeatGame() === null) y.delegateWeek();
  sp.advance = () => {};
  const g = sp.nextSeatGame();
  let recs: any[] = [];
  let input: any;
  sp.staffGameTap = () => ({ wrap: (r: any) => r, done: (x: any) => { recs = x.records as any[]; input = x.input; } });
  const o = sp.delegateGame();
  const seatTeam = input.teams[g.side];
  const seatIds = new Set(seatTeam.players.map((p: any) => p.playerId));
  const posOf = new Map<number, string>(); for (const t of input.teams) for (const p of t.players) posOf.set(p.playerId, `${p.position}#${p.jersey}`);
  for (const r of recs) {
    for (const f of (r.truth?.events ?? []).filter((e: any) => e.type === 'foul_committed')) {
      const who = f.playerId ?? f.player ?? f.by;
      const side = seatIds.has(who) ? 'SEAT' : 'opp';
      const key = `${side} ${f.foulId} ${f.phase} ${side === 'SEAT' && f.foulId === 'illegal_formation' ? posOf.get(who) : ''}`;
      tot[key] = (tot[key] ?? 0) + 1;
      if (!shown && side === 'SEAT') { shown = true; console.log('sample foul', JSON.stringify(f), 'by', posOf.get(who)); }
    }
  }
  console.log(seedHex, 'seat', o.points[g.side], 'opp', o.points[1 - g.side]);
}
console.log(Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v}\t${k}`).join('\n'));
