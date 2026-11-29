// The rest of the L1.3.1 promise set in careers (audit item 8, part 9): a chance to compete (first-team practice
// reps), "I will speak to the general manager" (the roster meeting log), redshirt and no redshirt (the redshirt
// line on the career's participation record) and "you will hear it from me first" (the demotion prompt).
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { rosterStandings } from '../../src/play/locker-room.ts';
import { playerTalksState, playerTalksWeek, promiseAllowed, talkTo } from '../../src/play/player-talks.ts';
import { PARTICIPATION_KEY, regularAppearances, type ParticipationGame } from '../../src/play/participation.ts';
import { raiseInRosterMeeting } from '../../src/play/roster-meeting.ts';
import { careerMeeting, promiseWords } from '../../src/play/room-screens.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
/** TEST DOUBLE for the world's own games (not a result model). */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}
const teamAt = (w: loop.LiveWorld, level: string): number => w.teams.find((t) => turnover.levelOfTeam(w, t.id) === level)!.id;
function headCoach(w: loop.LiveWorld, teamId: number): number {
  const j = [...w.jobs.values()].filter((x) => x.teamId === teamId && x.holderPersonId !== null).sort((a, b) => b.rung - a.rung || a.id - b.id)[0]!;
  return j.holderPersonId!;
}
const start = (level: 'pro' | 'college') => {
  const world = freshWorld();
  const seat = teamAt(world, level);
  world.userPersonId = headCoach(world, seat);
  const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
  return { world, seat, y };
};

describe('compete, speak to the GM and hear it first in a live pro career', () => {
  it('judges each from practices, the roster meeting log and the demotion answers', () => {
    const { world, seat, y } = start('pro');
    const ids = rosterStandings(world, seat).map((p) => p.id);
    const s = playerTalksState(world);
    const promised = (type: 'compete' | 'speak_to_gm' | 'hear_first', who: readonly number[]): number[] =>
      who.filter((id) => y.talkTo({ playerId: id, typeId: type === 'speak_to_gm' ? 'playing_time' : 'role_definition', approach: 'direct', promise: { type } }).promise !== null);

    // Level gates: redshirts are college promises.
    expect(() => y.talkTo({ playerId: ids[0]!, typeId: 'role_definition', approach: 'direct', promise: { type: 'redshirt' } })).toThrow(/college promise/);

    // A chance to compete for every player: the first practice week after it decides each one.
    const compete = promised('compete', ids);
    expect(compete.length).toBeGreaterThan(20);
    // Two "speak to the GM" promises: one he keeps by raising the player in the roster meeting, one he does not.
    const gm = promised('speak_to_gm', ids.slice(0, 8)).slice(0, 2);
    expect(gm.length).toBe(2);
    expect(y.inRosterMeeting).toBe(true);
    y.raiseInRosterMeeting(gm[0]!, 'starter');
    expect(y.rosterMeetingLog().map((r) => r.playerId)).toEqual([gm[0]]);
    expect(() => y.raiseInRosterMeeting(gm[0]!, 'bench' as never)).toThrow(/predicted role/);
    // Three "hear it from me first" promises.
    const hear = promised('hear_first', ids.slice(10, 20)).slice(0, 3);
    expect(hear.length).toBe(3);

    // A staff week resolves one practice block, so the window is the first two blocks: two weeks.
    y.delegateWeek();
    expect(s.promises.filter((x) => x.type === 'compete').every((p) => p.status === 'open' || p.status === 'void' || p.status === 'left')).toBe(true);
    y.delegateWeek();
    const window = y.practice.history.slice(0, 2);
    expect(window.length).toBe(2);
    expect(window.every((r) => r.firstTeam !== undefined && r.dayIndex !== undefined)).toBe(true);
    let kept = 0, broken = 0;
    for (const p of s.promises.filter((x) => x.type === 'compete')) {
      if (p.status === 'void' || p.status === 'left') continue;
      const n = window.filter((r) => (r.firstTeam?.[String(p.toPersonId)] ?? 0) > 0).length;
      expect(p.status).toBe(n >= 2 ? 'kept' : 'broken');
      if (p.status === 'kept') kept++; else broken++;
    }
    expect(kept).toBeGreaterThan(0);
    expect(broken).toBeGreaterThan(0);
    // The roster meeting was a week on: judged by now.
    const gmStatus = gm.map((id) => s.promises.find((p) => p.type === 'speak_to_gm' && p.toPersonId === id)!.status);
    expect(gmStatus).toEqual(['kept', 'broken']);

    // Hear it first: a role drop for each (the prompt the depth chart change raises), answered three ways.
    for (const id of hear) s.demotions.push({ playerId: id, fromRole: 'starter', toRole: 'rotation', duringGame: false, starterReturned: false });
    expect(() => y.talkTo({ playerId: hear[0]!, typeId: 'role_definition', approach: 'direct', promise: { type: 'hear_first' } })).toThrow(/already waiting/);
    y.answerDemotion(hear[0]!, 'tell_now');
    y.answerDemotion(hear[1]!, 'position_coach');
    const hearOf = (id: number) => s.promises.find((p) => p.type === 'hear_first' && p.toPersonId === id)!.status;
    expect(hearOf(hear[0]!)).toBe('kept');
    expect(hearOf(hear[1]!)).toBe('broken');
    expect(hearOf(hear[2]!)).toBe('open');
    // Unanswered at the next weekly pass: the chart posted before he heard it.
    playerTalksWeek(world, seat, rosterStandings(world, seat), y.promiseContext());
    expect(hearOf(hear[2]!)).toBe('broken');
    expect(promiseWords(s.promises.find((p) => p.type === 'hear_first')!)).toMatch(/hears any role change from you first/);
  });
});

describe('redshirt and no redshirt in a college career', () => {
  it('counts regular-season appearances against the redshirt line; the age model and pro seats refuse them', () => {
    const { world, seat, y } = start('college');
    const ids = rosterStandings(world, seat).map((p) => p.id);
    const ctx = y.promiseContext();
    expect(ctx.rule?.('eligibility.redshirt_max_games')).toBe(4);
    const elig = (id: number) => world.people.get(id)!.playing!.eligibility.college;
    const [a, b, c, d] = ids;
    for (const id of [a!, b!, c!]) Object.assign(elig(id), { clockStartYear: 2026, redshirtUsed: false });
    Object.assign(elig(d!), { clockStartYear: 2027, redshirtUsed: false });

    // The age model (enrolled 2027 or later) has no redshirt line (T5.2.1).
    expect(() => promiseAllowed(world, seat, 'college', d!, 'redshirt', ctx)).toThrow(/age model/);
    expect(() => promiseAllowed(world, seat, 'pro', a!, 'redshirt', ctx)).toThrow(/college promise/);
    expect(() => promiseAllowed(world, seat, 'college', a!, 'speak_to_gm', ctx)).toThrow(/pro promise/);
    // The meeting screen offers no roster meeting and no speak-to-GM promise at college.
    const m = careerMeeting(y, a!)!;
    expect(m.rosterRoles).toEqual([]);
    expect(m.subjects.flatMap((x) => x.responses).some((r) => r.promiseType === 'speak_to_gm')).toBe(false);
    expect(() => raiseInRosterMeeting(world, 'college', 'head_coach', rosterStandings(world, seat), a!, 'starter')).toThrow(/roster meeting/);

    const make = (id: number, type: 'redshirt' | 'no_redshirt') => {
      const o = talkTo(world, seat, 'college', rosterStandings(world, seat), { playerId: id, typeId: 'redshirt', approach: 'direct', promise: { type } }, ctx);
      expect(o.promise?.type).toBe(type);
      return o.promise!.id;
    };
    const pa = make(a!, 'redshirt');
    const pb = make(b!, 'no_redshirt');
    const pc = make(c!, 'redshirt');

    // Five regular-season games for a and b, four plus two postseason games for c (postseason does not count).
    const yr = world.date.seasonYear;
    const game = (i: number, post: boolean): ParticipationGame => ({
      gameId: 9000 + i, seasonTeamId: 0, teamId: seat, seasonYear: yr, dayIndex: world.date.dayIndex + 1 + i,
      teamSnaps: { off: 60, def: 60, st: 20 }, ...(post ? { postseason: true as const } : {}),
      players: [
        { id: a!, off: 10, def: 0, st: 0, carries: 0, receptions: 0, targets: 0, at: {} },
        { id: b!, off: 0, def: 0, st: 3, carries: 0, receptions: 0, targets: 0, at: {} },
        ...(i < 4 || post ? [{ id: c!, off: 5, def: 0, st: 0, carries: 0, receptions: 0, targets: 0, at: {} }] : []),
      ],
    });
    world.systemState.set(PARTICIPATION_KEY, { v: 1, games: [0, 1, 2, 3, 4].map((i) => game(i, false)).concat([game(5, true), game(6, true)]) });
    expect(regularAppearances(world, seat, a!, yr)).toBe(5);
    expect(regularAppearances(world, seat, c!, yr)).toBe(4);

    const s = playerTalksState(world);
    const status = (id: number) => s.promises.find((p) => p.id === id)!.status;
    playerTalksWeek(world, seat, rosterStandings(world, seat), { ...ctx, regularSeasonOver: false });
    expect([status(pa), status(pb), status(pc)]).toEqual(['broken', 'kept', 'open']);
    // c is past no line yet; once the regular season is over he has kept his redshirt.
    expect(() => promiseAllowed(world, seat, 'college', a!, 'redshirt', ctx)).toThrow(/past the redshirt line/);
    playerTalksWeek(world, seat, rosterStandings(world, seat), { ...ctx, regularSeasonOver: true });
    expect(status(pc)).toBe('kept');
  });
});
