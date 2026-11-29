// Career integrity, service side (thread "Check that screens and gameplay flow together", 2026-11-29): one pro
// career on the live world (`play.CareerYear`, the object the career screens are meant to drive) played through two
// seasons with the reference resolver. Each probe checks that an output changes the downstream state it should:
// seat games into the world's results and the season records, practice into the world, the staff's eye into the
// scouting desk, the season point into development, the draft and free agency into the seat roster, coach turnover,
// the world rosters into the seat's own games, and the save. The app side (what the shipped career root actually
// runs) is packages/app-ui/test/integrity/app-flow.test.ts. Flow map: test-results/integrity/career-flow.md;
// written up in /mnt/project-files/plans/career-flow-integrity-2026-11-29.md.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { afterAll, describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { WORLD_EVENT_TYPES } from '../../src/newgame/event-types.ts';
import { FlowMap, type Expected } from './flows.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point. The seat's games are real (reference resolver). */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

const WORLD_FIX = 'fix thread: bind turnover and the remaining world steps (audit items 1-2)';
/** Expected status of every probe. A break names who owns its fix; flip a row to pass when the fix lands. */
const EXPECTED: Readonly<Record<string, Expected>> = {
  'results.world': { status: 'pass' },
  'results.season-records': { status: 'pass' },
  'results.staff-seasons': { status: 'pass' },
  'practice.runs': { status: 'pass' },
  'practice.world': { status: 'break', owner: 'gap audit item 2 (teaching and practice have no effect); no fix thread named' },
  'scouting.observes': { status: 'pass' },
  'roster.seat-games': { status: 'break', owner: 'PR 429 (play the user games with real world rosters)' },
  'offseason.development': { status: 'pass' },
  'offseason.draft': { status: 'pass' },
  'offseason.free-agency': { status: 'pass' },
  'offseason.coach-hires': { status: 'pass' },
  'world.steps-bound': { status: 'break', owner: WORLD_FIX },
  'save.round-trip': { status: 'pass' },
  'season2.plays': { status: 'pass' },
};

const map = new FlowMap('career-flow', EXPECTED);
afterAll(() => map.write());
const probe = (id: string, from: string, to: string, ok: boolean, detail: string): void => {
  const msg = map.record(id, from, to, ok, detail);
  expect.soft(msg, msg ?? '').toBeNull();
};

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, eventTypes: WORLD_EVENT_TYPES });
}

const teamOfPerson = (w: loop.LiveWorld): Map<number, number> => {
  const m = new Map<number, number>();
  for (const [team, ids] of w.rosters) for (const id of ids) m.set(id, team);
  return m;
};

describe('career integrity: the live world career', () => {
  const world = freshWorld();
  const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
  const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
  const year = world.date.seasonYear;
  // The world before the offseason: the moves step (draft, free agency, signings) runs in week 0 of the next season.
  let jobs0 = new Map<number, number | null>(), team0 = new Map<number, number>(), seatRoster0 = new Set<number>(), pools0 = new Map<string, number[]>();

  it('the world rosters reach the seat team in its own games', () => {
    // The seat's next game input as the season session builds it: whose ids take the field for the seat team.
    const bench = y.season.benchSetup()!;
    const fielded = bench.input.teams[bench.side].players.map((p) => p.playerId);
    const roster = new Set(world.rosters.get(seat) ?? []);
    const mine = fielded.filter((id) => roster.has(id)).length;
    probe('roster.seat-games', 'world roster (draft, free agency, development)', 'players in the seat team\'s games', mine > 0,
      `${mine} of ${fielded.length} players in the seat game input are on the seat's world roster (${roster.size} rostered)`);
  });

  it('practice runs each week and the staff watch it; practice writes into the world', () => {
    // Practice on its own, on the world as it stands: does it change any world state (load, learning, development)?
    const before = loop.worldHash(world);
    const recs = y.practice.runWeek(world, seat);
    const after = loop.worldHash(world);
    probe('practice.runs', 'practice plan (staff week)', 'practice record and report', recs.length > 0 && Object.keys(recs[0]!.reps).length > 0,
      `${recs.length} practice(s), ${Object.keys(recs[0]?.reps ?? {}).length} players took reps`);
    probe('practice.world', 'practice reps and teaching', 'world state (player learning, load, development)', before !== after,
      before === after ? 'world hash unchanged by a practice week' : 'world hash changed');
    const s0 = y.scouting.save().sessions;
    recs.forEach((r, i) => y.scouting.observePractice(world, seat, r, i));
    probe('scouting.observes', 'practice and seat games', 'staff beliefs (scouting desk)', y.scouting.save().sessions > s0 && Object.keys(y.scouting.save().beliefs).length > 0,
      `${y.scouting.save().sessions - s0} session(s) folded in, beliefs on ${Object.keys(y.scouting.save().beliefs).length} players`);
  });

  it('a season of seat games feeds the world results and the season records', () => {
    while (y.delegateWeek()) { /* the staff runs the season */ }
    const played = y.season.state.games.length;
    const rows = world.results.filter((r) => r.competitionId === y.seatCompetitionId && r.seasonYear === year).length;
    probe('results.world', 'seat league games', 'world results', rows === played && played > 0, `${rows} world result rows for ${played} season games`);

    const mine = y.season.summary().teams.find((t) => t.teamId === y.season.seatTeamId)!;
    jobs0 = new Map([...world.jobs].map(([id, j]) => [id, j.holderPersonId]));
    team0 = teamOfPerson(world);
    seatRoster0 = new Set(world.rosters.get(seat) ?? []);
    const people0 = new Map([...seatRoster0].map((id) => [id, JSON.stringify(world.people.get(id))]));
    const staff0 = world.staffSeasons.length;
    pools0 = new Map([...world.pools].map(([k, ids]) => [k, [...ids]]));

    const s = y.runOffseason();
    const rec = s.records[seat];
    probe('results.season-records', 'seat season results', 'world season summary (record book, draft order)', !!rec && rec.wins === mine.wins && rec.losses === mine.losses,
      `world record ${rec ? `${rec.wins}-${rec.losses}-${rec.ties}` : 'missing'}, season ${mine.wins}-${mine.losses}-${mine.ties}`);
    const ss = world.staffSeasons.slice(staff0).find((x) => x.teamId === seat && x.seasonYear === year);
    probe('results.staff-seasons', 'seat season', 'coach record (staff seasons)', !!ss && ss.headCoachId !== null,
      ss ? `staff season ${year} for the seat, head coach ${ss.headCoachId ?? 'none'}` : 'no staff season row for the seat');

    // Development and aging at the season point: the seat's players still on the roster have changed records.
    const stayed = [...seatRoster0].filter((id) => (world.rosters.get(seat) ?? []).includes(id));
    const changed = stayed.filter((id) => JSON.stringify(world.people.get(id)) !== people0.get(id)).length;
    probe('offseason.development', 'season point (development, aging)', 'player records', changed > 0, `${changed} of ${stayed.length} returning seat players changed`);

    const unbound = loop.unboundSteps(y.systems).map((u) => u.step);
    probe('world.steps-bound', 'career week and season point', 'every world step runs', unbound.length === 0, `unbound: ${unbound.join(', ') || 'none'}`);
  }, 600_000);

  it('the career saves after the offseason and plays on the same way', () => {
    const saved = JSON.parse(JSON.stringify(y.save()));
    const back = CareerYear.restore({ content: CONTENT, games: doubleGames, resolver: 'reference' }, saved);
    const same0 = back.view().worldHash === y.view().worldHash;
    // The restored career plays the next week (week 0: the moves step runs the draft and free agency). Only the
    // restored copy plays it: a second copy would double the slowest week of the test (about 2 minutes each).
    back.delegateWeek();
    const w = back.world;
    // Arrivals on the seat roster, by where they were before the offseason.
    const now = w.rosters.get(seat) ?? [];
    const arrivals = now.filter((id) => !seatRoster0.has(id));
    const fromCollege = arrivals.filter((id) => { const t = team0.get(id); return t !== undefined && turnover.levelOfTeam(w, t) === 'college'; });
    const fromPro = arrivals.filter((id) => { const t = team0.get(id); return t !== undefined && turnover.levelOfTeam(w, t) === 'pro'; });
    const unattached = arrivals.length - fromCollege.length - fromPro.length;
    // A drafted player: a college player before the offseason (on a college roster, or out of one into a pool).
    const pooled = new Set([...pools0.entries()].flatMap(([k, ids]) => ids.map((id) => `${k}:${id}`)));
    const poolOf = (id: number) => [...pools0.keys()].filter((k) => pooled.has(`${k}:${id}`));
    const where = arrivals.map((id) => (team0.has(id) ? turnover.levelOfTeam(w, team0.get(id)!) : poolOf(id).join('+') || (w.people.has(id) ? 'none' : 'new')));
    const tally = [...new Set(where)].map((k) => `${k} ${where.filter((x) => x === k).length}`).join(', ');
    const drafted = arrivals.filter((id, i) => where[i] === 'college' || /draft|college/i.test(where[i]!));
    probe('offseason.draft', 'draft', 'seat roster', drafted.length > 0, `${drafted.length} drafted arrivals; all ${arrivals.length} arrivals by origin: ${tally || 'none'}`);
    probe('offseason.free-agency', 'free agency and trades', 'seat roster', fromPro.length + unattached > 0, `${fromPro.length} from other pro rosters, ${unattached} unattached`);

    // Coach turnover: seats that got a new holder over the offseason (hires), and seats left open.
    let hires = 0, opened = 0;
    for (const [id, j] of w.jobs) {
      const was = jobs0.get(id) ?? null;
      if (j.holderPersonId !== null && j.holderPersonId !== was) hires++;
      if (j.holderPersonId === null && was !== null) opened++;
    }
    probe('offseason.coach-hires', 'season results and coach exits', 'coach firings and hires (staff seats)', hires > 0, `${hires} seats filled by a new holder, ${opened} seats left open`);
    probe('save.round-trip', 'save and load', 'same world and same next week', same0 && back.season.state.games.length > 0, `hash after load ${same0 ? 'equal' : 'differs'}; the restored career played ${back.season.state.games.length} games of the next week`);
    probe('season2.plays', 'offseason', 'next season', back.season.options.seasonYear === year + 1 && back.season.state.games.length > 0,
      `season ${back.season.options.seasonYear}, ${back.season.state.games.length} games played`);
  }, 300_000);
});
