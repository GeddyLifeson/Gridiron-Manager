// Staff-run seat game blowouts (full-app test 2026-11-30: 7-70, 61-0, 3-40). Plays the same seat schedule twice on
// identical worlds: (A) as the app does, the seat from the staff's depth chart through the staff session; (B) the
// all-AI game on the same world teams. Prints each week's score and margin. Usage: npx tsx scripts/seat-blowout-probe.ts [weeks] [seedHex] [pro|college]
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, seatDepthOf } from '../packages/app-services/src/play/index.ts';
import { appWorldContent } from '../packages/app-services/src/newgame/content.ts';
import { worldLogInput } from '../packages/app-services/src/newgame/event-types.ts';

const ROOT = resolvePath(fileURLToPath(import.meta.url), '../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const weeks = Number(process.argv[2] ?? 6); // number of seeds (worlds), one seat game each
const seedHex = process.argv[3] ?? '00000000c0ffee01';
const level = (process.argv[4] ?? 'pro') as 'pro' | 'college';
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function world(seedHex: string): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({ seedHex, size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

type Mode = 'chart' | 'staff' | 'ai';
function once(seed: string, mode: Mode): { line: string; seat: number; opp: number } {
  const w = world(seed);
  const seat = w.teams.find((t) => turnover.levelOfTeam(w, t.id) === level)!.id;
  const y = CareerYear.start({ world: w, content: CONTENT, seatTeamId: seat, games: doubleGames });
  const sp = y.season;
  if (mode === 'chart') sp.setDepthChart(seatDepthOf(w, seat));
  // The staff session on the world team, no depth chart: seatMods set (returning nothing) takes that path.
  if (mode === 'staff') sp.seatMods = () => null;
  while (sp.nextSeatGame() === null) y.delegateWeek();
  (sp as unknown as { advance: () => void }).advance = () => {};
  const g = sp.nextSeatGame()!;
  const t0 = Date.now();
  const o = sp.delegateGame();
  const s = g.side;
  return { line: `seed ${seed} side ${s}: seat ${o.points[s]} opp ${o.points[1 - s]} plays ${o.plays} (${((Date.now() - t0) / 1000).toFixed(1)} s)`, seat: o.points[s]!, opp: o.points[1 - s]! };
}
function run(mode: Mode): { line: string; seat: number; opp: number }[] {
  const out = [];
  for (let k = 0; k < weeks; k += 1) out.push(once(seedHex.slice(0, 14) + k.toString(16).padStart(2, '0'), mode));
  return out;
}
const MODES: Mode[] = (process.argv[5]?.split(',') as Mode[] | undefined) ?? ['chart', 'staff', 'ai'];
const LABEL: Record<Mode, string> = { chart: 'A: staff session with the depth chart (app path)', staff: 'C: staff session on the world team (no depth chart)', ai: 'B: all-AI on world teams' };
for (const mode of MODES) {
  const rows = run(mode);
  console.log(LABEL[mode]);
  for (const r of rows) console.log('  ' + r.line);
  const m = rows.map((r) => r.seat - r.opp);
  console.log(`  mean margin ${(m.reduce((a, b) => a + b, 0) / m.length).toFixed(1)}, mean |margin| ${(m.reduce((a, b) => a + Math.abs(b), 0) / m.length).toFixed(1)}, seat pts ${(rows.reduce((a, r) => a + r.seat, 0) / rows.length).toFixed(1)}, opp pts ${(rows.reduce((a, r) => a + r.opp, 0) / rows.length).toFixed(1)}`);
}
