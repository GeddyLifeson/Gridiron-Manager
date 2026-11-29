// One-on-one talks and promises in a live career (audit item 8, part 6): a talk writes its memory to the
// player's record about the user, a start promise is judged at the next weekly pass against his role that week
// and moves coach_word, role drops raise one prompt each, and the state is saved with the world.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { relationshipStore } from '../../src/relationships/index.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { rosterStandings } from '../../src/play/locker-room.ts';
import { playerTalksState, playerTalksWeek, userSeat, roleOf, PLAYER_TALKS_KEY } from '../../src/play/player-talks.ts';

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
/** The seat team's head coach (highest rung) stands in for the user. */
function headCoach(w: loop.LiveWorld, teamId: number): number {
  const j = [...w.jobs.values()].filter((x) => x.teamId === teamId && x.holderPersonId !== null).sort((a, b) => b.rung - a.rung || a.id - b.id)[0]!;
  return j.holderPersonId!;
}

describe('career one-on-one talks and promises', () => {
  it('a talk writes its memory to his record about the user; a start promise is judged at the next pass and moves coach_word', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = headCoach(world, seat);
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    expect(userSeat(world, seat).rung).toBe('head_coach');

    const st = rosterStandings(world, seat);
    const starter = st.find((p) => p.role === 'starter' && p.unit === 'offense')!;
    const reserve = st.find((p) => p.role === 'reserve' && p.unit === 'defense')!;
    expect(() => y.talkTo({ playerId: -1, typeId: 'praise', approach: 'direct' })).toThrow(/not on the roster/);
    expect(() => y.talkTo({ playerId: starter.id, typeId: 'redshirt', approach: 'direct' })).toThrow(/does not hold/);
    expect(() => y.talkTo({ playerId: starter.id, typeId: 'playing_time', approach: 'direct', promise: { type: 'jersey_number' as never } })).toThrow(/not judged in careers/);

    const key = (id: number) => `${id}:${world.userPersonId}`;
    const before = relationshipStore(world).records[key(starter.id)];
    const t = y.talkTo({ playerId: starter.id, typeId: 'role_definition', approach: 'direct', promise: { type: 'start' } });
    if (t.held) {
      const after = relationshipStore(world).records[key(starter.id)]!;
      expect(after.memories.some((m) => m.kind.startsWith('talk_'))).toBe(true);
      expect(after.memories.length).toBeGreaterThan(before?.memories.length ?? 0);
      expect(t.promise?.type).toBe('start');
      expect(t.promise?.beyondAuthority).toBe(false);
    }
    const t2 = y.talkTo({ playerId: reserve.id, typeId: 'role_definition', approach: 'supportive', promise: { type: 'start' } });

    // The meeting screen reads the tracker and the subject.
    const view = y.meeting(starter.id);
    expect(view.subject?.personId).toBe(starter.id);
    expect(view.subject?.depthChartRole).toBe('starter');
    expect(view.mayPromise).toBe(true);
    expect(view.tracker.length).toBe([t, t2].filter((x) => x.promise).length);

    // Judged at the first weekly pass on or after the due date (a week on): a starter who still starts is kept,
    // a reserve who does not start is broken.
    const s = playerTalksState(world);
    for (let i = 0; i < 3 && s.promises.some((p) => p.status === 'open'); i++) y.delegateWeek();
    expect(s.promises.filter((p) => p.status === 'open')).toEqual([]);
    expect(s.promises).toHaveLength(2); // both talks were held (trust starts far above the decline line)
    const byTo = new Map(s.promises.map((p) => [p.toPersonId, p.status] as const));
    const roles = new Map(rosterStandings(world, seat).map((p) => [p.id, roleOf(p)] as const));
    for (const [id, status] of byTo) {
      if (status === 'void' || status === 'left') continue;
      expect(status).toBe(roles.get(id) === 'starter' ? 'kept' : 'broken');
    }
    const kinds = (s.word?.history ?? []).map((h) => h.kind);
    expect(kinds.length).toBe([...byTo.values()].filter((v) => v === 'kept' || v === 'broken').length);
    if (byTo.get(reserve.id) === 'broken') {
      expect(relationshipStore(world).records[key(reserve.id)]!.memories.some((m) => m.kind === 'promise_broken')).toBe(true);
      expect(kinds).toContain('promise_broken');
    }
    expect(y.meeting().honesty.kept + y.meeting().honesty.broken).toBe(kinds.length);

    // Saved with the world's system state.
    expect(world.systemState.get(PLAYER_TALKS_KEY)).toBe(s);
    expect(JSON.parse(JSON.stringify(s)).promises.length).toBe(s.promises.length);
  });

  it('L1.2.3: a role drop between two passes raises exactly one prompt; answering writes a memory and clears it', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = headCoach(world, seat);
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    const st = rosterStandings(world, seat);
    expect(playerTalksWeek(world, seat, st).newDemotions).toBe(0); // first pass only records roles
    const starter = st.find((p) => p.role === 'starter')!;
    const dropped = st.map((p) => (p.id === starter.id ? { ...p, role: 'rotation' as const } : p));
    expect(playerTalksWeek(world, seat, dropped).newDemotions).toBe(1);
    expect(playerTalksWeek(world, seat, dropped).newDemotions).toBe(0);
    expect(y.demotions().map((d) => d.playerId)).toEqual([starter.id]);
    y.answerDemotion(starter.id, 'tell_now');
    expect(y.demotions()).toEqual([]);
    expect(relationshipStore(world).records[`${starter.id}:${world.userPersonId}`]!.memories.length).toBeGreaterThan(0);
    expect(() => y.answerDemotion(starter.id, 'tell_now')).toThrow();
  });
});
