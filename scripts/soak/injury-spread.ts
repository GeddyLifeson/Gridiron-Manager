// Club injury-burden spread on a real world run (research/injury-spread-gap-2026-11-29.md, Finding 1 follow-up).
// Pro games are played by the real engine on world rosters (gameday worldTeamsOf), so their J10 injuries reach the
// D11 health step; college games are a TEST DOUBLE (home wins by a point) to keep the run short. Each week after the
// pass, every pro club's players kept out by an open case are counted: games lost per club and season (unweighted
// AGL). Prints the across-club CV per season and the year-to-year club correlation.
//   npx tsx scripts/soak/injury-spread.ts --seed=00000000c0ffee01 --seasons=3 [--out=file.json]
import { writeFileSync } from 'node:fs';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { appWorldContent } from '../../packages/app-services/src/newgame/content.ts';
import { worldLogInput } from '../../packages/app-services/src/newgame/event-types.ts';
import { bindSystems } from '../../packages/app-services/src/newgame/binding.ts';

const arg = (k: string, d: string): string => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const seedHex = arg('seed', '00000000c0ffee01');
const nSeasons = Number(arg('seasons', '3'));
const out = arg('out', '');

const app = appWorldContent();
const setup = generation.createSetup({ seedHex, size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
const real = seasons.historyGamePort({ teamsOf: seasons.gameday.worldTeamsOf() });
const double: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });
const isPro = (id: number): boolean => turnover.levelOfTeam(world, id) === 'pro';
const port: loop.GamePort = (req) => (isPro(req.game.homeTeamId) && isPro(req.game.awayTeamId) ? real(req) : double(req));
const { systems, schedule } = bindSystems(world, { games: port, livingWorld: true });

const rows: { season: number; teamId: number; lost: number; surface: string; meanAge: number }[] = [];
const t0 = Date.now();
for (let s = 0; s < nSeasons; s++) {
  const year = world.date.seasonYear;
  const lost = new Map<number, number>();
  const weeks = schedule.weeksInSeason(world);
  while (world.week < weeks) {
    loop.runWeek(world, systems);
    const outNow = seasons.gameday.outThisWeek(world);
    for (const t of world.teams) {
      if (!isPro(t.id) || !loop.isActive(world, t.id)) continue;
      const r = world.rosters.get(t.id) ?? [];
      lost.set(t.id, (lost.get(t.id) ?? 0) + r.filter((p) => outNow.has(p)).length);
    }
  }
  for (const [teamId, n] of lost) {
    const t = world.teams.find((x) => x.id === teamId)!;
    const r = world.rosters.get(teamId) ?? [];
    const ages = r.map((p) => world.people.get(p)).filter((p) => p?.playing).map((p) => year - p!.birthDate.seasonYear);
    rows.push({ season: year, teamId, lost: n, surface: world.venues.find((v) => v.id === t.homeVenueId)?.surfaceType ?? '?', meanAge: ages.reduce((a, b) => a + b, 0) / Math.max(1, ages.length) });
  }
  loop.runSeasonPoint(world, systems, { weeksInSeason: weeks });
  const these = rows.filter((r) => r.season === year).map((r) => r.lost);
  const m = these.reduce((a, b) => a + b, 0) / these.length;
  const sd = Math.sqrt(these.reduce((a, b) => a + (b - m) ** 2, 0) / (these.length - 1));
  console.log(`season ${year}: clubs ${these.length}, mean games lost ${m.toFixed(1)}, sd ${sd.toFixed(1)}, cv ${(sd / m).toFixed(3)}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const years = [...new Set(rows.map((r) => r.season))];
for (let i = 1; i < years.length; i++) {
  const a = rows.filter((r) => r.season === years[i - 1]), b = new Map(rows.filter((r) => r.season === years[i]).map((r) => [r.teamId, r.lost]));
  const pairs = a.filter((r) => b.has(r.teamId)).map((r) => [r.lost, b.get(r.teamId)!] as const);
  const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length, my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  const cov = pairs.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0), vx = pairs.reduce((s, p) => s + (p[0] - mx) ** 2, 0), vy = pairs.reduce((s, p) => s + (p[1] - my) ** 2, 0);
  console.log(`year-to-year r ${years[i - 1]}->${years[i]}: ${(cov / Math.sqrt(vx * vy)).toFixed(3)} over ${pairs.length} clubs`);
}
if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
