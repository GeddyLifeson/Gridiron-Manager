// A staff-run seat game on a world with no past scored 0 every week in the app (0-50, 0-48, 0-65, 2026-11-29): the
// user's depth-chart players had never worn a number, so each took `person id % 100` and receivers wore lineman
// numbers. The engine flagged an illegal formation on every offensive snap. Every chart player now wears a number
// in his position's band, and the staff-run game scores.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, seatDepthOf } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

/** A world with no past ("No past: start in 2026"): nobody has worn a number yet. */
function noPastWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

const inBand = (n: number, position: string): boolean =>
  (seasons.gameday.JERSEY_BANDS[position] ?? [[1, 99]]).some(([a, b]) => n >= a && n <= b);

describe('seat team numbers on a world with no past', () => {
  it('every chart player wears a number in his band, and the staff-run game (tick engine) scores', () => {
    const world = noPastWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
    const sp = y.season;
    // As the app does (start.ts): the seat plays from the staff's opening depth chart.
    sp.setDepthChart(seatDepthOf(world, seat));
    while (sp.nextSeatGame() === null) y.delegateWeek();
    // The bug's precondition: chart people with no number of their own.
    const roster = world.rosters.get(seat) ?? [];
    expect(roster.filter((id) => world.people.get(id)?.playing?.lastJersey == null).length).toBeGreaterThan(0);

    // Make the old fallback's worst case certain here (in the app it was person ids like 3560 -> 60): the seat's
    // receivers carry lineman numbers. The engine flags any of them on the field as an illegal formation.
    let k = 0;
    for (const id of roster) {
      const pl = world.people.get(id)?.playing;
      if (pl && (pl.position === 'WR' || pl.position === 'TE') && pl.lastJersey == null) (pl as { lastJersey: number | null }).lastJersey = 60 + (k++ % 20);
    }
    expect(k).toBeGreaterThan(0);
    sp.setDepthChart(seatDepthOf(world, seat));

    const { input, side } = sp.benchSetup()!;
    const own = input.teams[side];
    const numbers = own.players.map((p) => p.jersey);
    expect(new Set(numbers).size).toBe(numbers.length);
    for (const p of own.players) expect(inBand(p.jersey, p.position), `${p.playerId} ${p.position} #${p.jersey}`).toBe(true);
    // Passers, kickers and punters wear 1-19: the scrimmage-kick backfield is checked for eligible numbers, and a
    // kicker in the 90s (the bands were used up before he was numbered) drew an illegal formation on every kick.
    for (const p of own.players) if (['QB', 'K', 'P'].includes(p.position)) expect(p.jersey, `${p.playerId} ${p.position}`).toBeLessThanOrEqual(19);

    // The staff play the seat's game; the step's other games are not needed here, so the season stays on the step.
    (sp as unknown as { advance: () => void }).advance = () => {};
    let records: readonly { readonly truth?: { readonly events?: readonly { type: string; foulId?: string; playerId?: number }[] } }[] = [];
    sp.staffGameTap = () => ({ wrap: (r) => r, done: (g) => { records = g.records as typeof records; } });
    const o = sp.delegateGame();
    const ownIds = new Set(own.players.map((p) => p.playerId));
    // Illegal formations by the seat's side: PR 586 found 30 in one game, all by the kicker wearing 91.
    const seatFormation = records.flatMap((r) => r.truth?.events ?? []).filter((e) => e.type === 'foul_committed' && e.foulId === 'illegal_formation' && ownIds.has(e.playerId ?? -1));
    // A lineman can still line up wrong now and then (real offenses draw a few a season); not one on every kick.
    expect(seatFormation.length).toBeLessThan(3);
    // One seeded game: the bug scored 0; a field goal game is a real result (margins pass 28 moved this seed from 7+ to 3).
    expect(o.points[side]).toBeGreaterThan(0);
    expect(o.plays).toBeGreaterThan(100);
  }, 300_000);
});
