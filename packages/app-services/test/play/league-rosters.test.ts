// League rosters from the live world (G-15, C5): the seat competition's clubs with the world's rosters, signed in
// through the roster engine; a move the user files changes the world's roster; the state is saved with the year.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { roster } from '@gm/league';
import { CareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { playerFactsOf } from '../../src/play/league-rosters.ts';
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
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

describe('league rosters from the world', () => {
  it('builds every club of the seat league, files a move into the world, and saves', () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    const comp = world.competitions.find((c) => c.id === y.seatCompetitionId)!;
    const built = y.leagueRosters();
    expect(built.over).toEqual([]);
    // The pro rules file lacks one key in each of the practice squad, reserve and waiver groups (2026-11-29): those
    // groups are left out and named, never filled with a guessed value (LR-05).
    expect(built.unsourced.map((u) => u.group).sort()).toEqual(['roster.ir_min_games', 'roster.practice_squad_size', 'waivers.claim_period_hours']);
    expect(built.state.clubs.map((c) => c.clubId)).toEqual([...comp.teamIds].sort((a, b) => a - b));
    for (const c of built.state.clubs) expect(c.entries.map((e) => e.personId)).toEqual(world.rosters.get(c.clubId) ?? []);
    expect(roster.validateRosters(built.state, built.rules)).toEqual([]);
    // Every rostered person carries his facts; quarterbacks are told apart by position.
    const ids = built.state.clubs.flatMap((c) => c.entries.map((e) => e.personId));
    expect(Object.keys(built.state.players)).toHaveLength(ids.length);
    expect(ids.some((id) => playerFactsOf(world, id).quarterback)).toBe(true);

    // The user releases a player: the world's roster loses him, the league state keeps the move.
    const cut = world.rosters.get(seat)!.at(-1)!;
    const r = y.fileRosterMove({ type: 'release', clubId: seat, personId: cut });
    expect(r.ok).toBe(true);
    expect(world.rosters.get(seat)).not.toContain(cut);
    // A refused move changes nothing.
    const before = JSON.stringify(world.rosters.get(seat));
    const bad = y.fileRosterMove({ type: 'release', clubId: seat, personId: 999_999_999 });
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(world.rosters.get(seat))).toBe(before);

    // Saved with the year and back.
    const back = CareerYear.restore({ content: CONTENT, games: doubleGames, resolver: 'reference' }, JSON.parse(JSON.stringify(y.save())));
    expect(back.leagueRosters().state).toEqual(y.leagueRosters().state);
    expect(back.view().worldHash).toBe(y.view().worldHash);
  }, 300_000);
});
