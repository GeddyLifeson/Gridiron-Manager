// Week step times (speed audit 2026-12-01): a fresh world of the given size, the career year's own week loop with
// the world's games through a TEST DOUBLE (the app plays them in workers), so what is timed is the rest of a week:
// the world's systems and the seat's season. Prints each week's time; with --cpu-prof, profile it.
//   npx tsx packages/app-services/test/play/tools/week-probe.ts [--size=full] [--weeks=8]
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../../src/play/index.ts';
import { appWorldContent } from '../../../src/newgame/content.ts';
import { worldLogInput } from '../../../src/newgame/event-types.ts';

const arg = (k: string, d: string): string => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const ROOT = resolvePath(import.meta.dirname, '../../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
/** TEST DOUBLE for the world's own games (not a result model). */
const doubleGames: loop.GamePort = (req) => ({ homePoints: 10 + (req.game.homeTeamId % 7), awayPoints: 7 + (req.game.awayTeamId % 9), passPlays: 30, runPlays: 25 });
const app = appWorldContent();
let t = performance.now();
const setup = generation.createSetup({ seedHex: '00000000c0ffee31', size: arg('size', 'full') as 'full', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
console.log(`world ${((performance.now() - t) / 1000).toFixed(1)} s, people ${world.people.size}`);
const level = arg('level', 'college');
const seat = world.teams.find((x) => turnover.levelOfTeam(world, x.id) === level)!.id;
const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
for (let w = 1; w <= Number(arg('weeks', '8')); w++) {
  t = performance.now();
  const more = y.delegateWeek();
  console.log(`week ${w}: ${((performance.now() - t) / 1000).toFixed(2)} s (world week ${y.view().worldWeek})`);
  if (!more) break;
}
