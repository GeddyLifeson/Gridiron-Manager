// Club injury-burden spread on a real world run (research/injury-spread-gap-2026-11-29.md, Finding 1 follow-up).
// Pro games are played by the real engine on world rosters (gameday worldTeamsOf), so their J10 injuries reach the
// D11 health step; college games are a TEST DOUBLE (home wins by a point) to keep the run short. Each week after the
// pass, every pro club's players kept out by an open case are counted: games lost per club and season (unweighted
// AGL). Prints the across-club CV per season and the year-to-year club correlation.
//   npx tsx scripts/soak/injury-spread.ts --seed=00000000c0ffee01 --seasons=3 [--out=file.json]
import { writeFileSync } from 'node:fs';
import { generation, health, loop, season as seasons, turnover } from '@gm/world';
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

const rows: { season: number; teamId: number; lost: number; lostAll: number; episodes: number; surface: string; meanAge: number }[] = [];
// Pro regular season length: the history schedule plays every club every week until regularGames (no byes).
const proComp = world.competitions.find((c) => c.teamIds.some((id) => isPro(id)))!;
const proRegular = app.content.seasonGamesByLevelId?.[proComp.name] ?? app.content.levels[proComp.level as keyof typeof app.content.levels].seasonGames;
const t0 = Date.now();
const episodeRows: { typeId: string; weeks: number; censored: boolean }[] = [];
for (let s = 0; s < nSeasons; s++) {
  const year = world.date.seasonYear;
  const lost = new Map<number, number>(), lostAll = new Map<number, number>(), episodes = new Map<number, number>();
  let outBefore = new Set<number>();
  const started = new Map<number, { week: number; typeId: string }>();
  const weeks = schedule.weeksInSeason(world);
  while (world.week < weeks) {
    loop.runWeek(world, systems);
    const regular = world.week <= proRegular; // runWeek has advanced the week: weeks 1..proRegular were regular games
    const outNow = seasons.gameday.outThisWeek(world);
    for (const t of world.teams) {
      if (!isPro(t.id) || !loop.isActive(world, t.id)) continue;
      const r = world.rosters.get(t.id) ?? [];
      const n = r.filter((p) => outNow.has(p)).length;
      lostAll.set(t.id, (lostAll.get(t.id) ?? 0) + n);
      // Regular-season measures (real targets are regular season): out-weeks and new out episodes.
      if (regular && world.week < proRegular) lost.set(t.id, (lost.get(t.id) ?? 0) + n);
      if (regular) episodes.set(t.id, (episodes.get(t.id) ?? 0) + r.filter((p) => outNow.has(p) && !outBefore.has(p)).length);
    }
    if (regular) {
      const typeOf = new Map(health.healthOf(world).cases.map((c) => [c.personId, c.typeId] as const));
      for (const p of outNow) if (!outBefore.has(p)) started.set(p, { week: world.week, typeId: typeOf.get(p) ?? '?' });
      for (const p of outBefore) if (!outNow.has(p) && started.has(p)) { const e = started.get(p)!; episodeRows.push({ typeId: e.typeId, weeks: world.week - e.week, censored: false }); started.delete(p); }
    }
    if (world.week === proRegular) { for (const [, e] of started) episodeRows.push({ typeId: e.typeId, weeks: world.week - e.week + 1, censored: true }); started.clear(); }
    outBefore = outNow;
  }
  for (const [teamId, n] of lost) {
    const t = world.teams.find((x) => x.id === teamId)!;
    const r = world.rosters.get(teamId) ?? [];
    const ages = r.map((p) => world.people.get(p)).filter((p) => p?.playing).map((p) => year - p!.birthDate.seasonYear);
    rows.push({ season: year, teamId, lost: n, lostAll: lostAll.get(teamId) ?? 0, episodes: episodes.get(teamId) ?? 0, surface: world.venues.find((v) => v.id === t.homeVenueId)?.surfaceType ?? '?', meanAge: ages.reduce((a, b) => a + b, 0) / Math.max(1, ages.length) });
  }
  loop.runSeasonPoint(world, systems, { weeksInSeason: weeks });
  const these = rows.filter((r) => r.season === year).map((r) => r.lost);
  const m = these.reduce((a, b) => a + b, 0) / these.length;
  const sd = Math.sqrt(these.reduce((a, b) => a + (b - m) ** 2, 0) / (these.length - 1));
  const yr = rows.filter((r) => r.season === year);
  const all = yr.reduce((a, r) => a + r.lostAll, 0) / yr.length, ep = yr.reduce((a, r) => a + r.episodes, 0) / yr.length;
  console.log(`season ${year}: clubs ${these.length}, regular weeks ${proRegular}, mean games lost (regular) ${m.toFixed(1)}, sd ${sd.toFixed(1)}, cv ${(sd / m).toFixed(3)}; all weeks ${all.toFixed(1)}; out episodes ${ep.toFixed(1)} (${(ep / proRegular).toFixed(2)} per team game), ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const years = [...new Set(rows.map((r) => r.season))];
for (let i = 1; i < years.length; i++) {
  const a = rows.filter((r) => r.season === years[i - 1]), b = new Map(rows.filter((r) => r.season === years[i]).map((r) => [r.teamId, r.lost]));
  const pairs = a.filter((r) => b.has(r.teamId)).map((r) => [r.lost, b.get(r.teamId)!] as const);
  const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length, my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  const cov = pairs.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0), vx = pairs.reduce((s, p) => s + (p[0] - mx) ** 2, 0), vy = pairs.reduce((s, p) => s + (p[1] - my) ** 2, 0);
  console.log(`year-to-year r ${years[i - 1]}->${years[i]}: ${(cov / Math.sqrt(vx * vy)).toFixed(3)} over ${pairs.length} clubs`);
}
{
  const w = episodeRows.map((e) => e.weeks), m = w.reduce((a, b) => a + b, 0) / Math.max(1, w.length);
  const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, w.length - 1));
  const hist = new Map<number, number>(); for (const x of w) hist.set(Math.min(10, x), (hist.get(Math.min(10, x)) ?? 0) + 1);
  console.log(`episode weeks: n ${w.length}, mean ${m.toFixed(2)}, cv ${(sd / m).toFixed(2)}; dist ${[...hist].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}:${((100 * n) / w.length).toFixed(1)}`).join(' ')}`);
  const byType = new Map<string, number[]>(); for (const e of episodeRows) byType.set(e.typeId, [...(byType.get(e.typeId) ?? []), e.weeks]);
  console.log('by type (share, median weeks): ' + [...byType].sort((a, b) => b[1].length - a[1].length).map(([t, v]) => `${t} ${((100 * v.length) / w.length).toFixed(1)}% ${[...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]}`).join(', '));
}
if (out) writeFileSync(out, JSON.stringify({ rows, episodes: episodeRows }, null, 1));
