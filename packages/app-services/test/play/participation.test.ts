// Seat players' usage per game (audit item 8, part 8): the season session files snaps by unit, the team's snaps,
// carries, receptions, targets and lined-up spots of the seat's world side; the career keeps them under
// career.participation; snap-share, touches, targets and position promises are judged on them (L1.3.1).
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import type { PlayRecord } from '@gm/schema';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { rosterStandings } from '../../src/play/locker-room.ts';
import { playerTalksState, promiseMeasure } from '../../src/play/player-talks.ts';
import { PARTICIPATION_KEY, participationOf, playerGamesSince, positionShare, sideParticipation, slotOfRole, type ParticipationStore } from '../../src/play/participation.ts';
import { careerMeeting, promiseWords, talkRequestOf } from '../../src/play/room-screens.ts';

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

/** A play record with only what participation reads: the fielded players and their role labels. */
const rec = (i: number, snapping: [number, string][], opposing: [number, string][]): PlayRecord =>
  ({ index: i, calls: { snapping: { players: snapping.map(([playerId, role]) => ({ playerId, role })) }, opposing: { players: opposing.map(([playerId, role]) => ({ playerId, role })) } } }) as unknown as PlayRecord;

describe('participation from play records', () => {
  it('counts unit snaps from the credits, the team snaps once a play, and the spot from the role label', () => {
    // Side 0 on offense for plays 0 and 1 (play 1 has a carry and a target), on defense for play 2, a punt (special teams) on play 3.
    const records = [
      rec(0, [[1, 'X'], [2, 'H'], [3, 'Y']], [[9, 'MIKE']]),
      rec(1, [[1, 'Z'], [2, 'H'], [3, 'R']], [[9, 'MIKE']]),
      rec(2, [[9, 'X']], [[1, 'LCB'], [3, 'SS']]),
      rec(3, [[9, 'R1']], [[1, 'KR']]),
    ];
    const credits = (r: PlayRecord) => {
      const i = (r as unknown as { index: number }).index;
      const off = i < 2 ? 0 : 1;
      const st = i === 3;
      const out: { side: number; playerId: number; statId: string; value: number }[] = [];
      for (const p of r.calls.snapping.players) out.push({ side: off, playerId: p.playerId, statId: st ? 'snaps_special_teams' : 'snaps_offense', value: 1 });
      for (const p of r.calls.opposing.players) out.push({ side: 1 - off, playerId: p.playerId, statId: st ? 'snaps_special_teams' : 'snaps_defense', value: 1 });
      if (i === 1) out.push({ side: 0, playerId: 3, statId: 'rush_carries', value: 1 }, { side: 0, playerId: 1, statId: 'targets', value: 1 }, { side: 0, playerId: 1, statId: 'receptions', value: 1 });
      return out;
    };
    const slots: Record<number, string> = { 1: 'WR', 2: 'TE', 3: 'RB' };
    const r = sideParticipation(records, 0, credits, (id) => slots[id] ?? null);
    expect(r.teamSnaps).toEqual({ off: 2, def: 1, st: 1 });
    const by = new Map(r.players.map((p) => [p.id, p]));
    expect(by.get(1)).toMatchObject({ off: 2, def: 1, st: 1, receptions: 1, targets: 1, carries: 0, at: { WR: 2, CB: 1 } });
    expect(by.get(2)!.at).toEqual({ TE: 2 }); // H at his own slot when he is a tight end
    expect(by.get(3)).toMatchObject({ off: 2, def: 1, carries: 1, at: { TE: 1, RB: 1, S: 1 } });
    expect(by.has(9)).toBe(false); // the other side
    // Side 1 sees the special-teams snap.
    expect(sideParticipation(records, 1, credits, () => null).teamSnaps).toEqual({ off: 1, def: 2, st: 1 });
    expect(slotOfRole('H', 'WR')).toBe('WR');
    expect(slotOfRole('H', null)).toBe('WR');
    expect(slotOfRole('KR', null)).toBeNull();
    expect(slotOfRole('offense', 'TE')).toBe('TE');
  });

  it('checks a usage promise measure', () => {
    expect(() => promiseMeasure('snap_share', { games: 0, threshold: 0.5 })).toThrow(/whole number of games/);
    expect(() => promiseMeasure('snap_share', { games: 2, threshold: 1.2 })).toThrow(/at most 1/);
    expect(() => promiseMeasure('touches', { games: 2 })).toThrow(/threshold/);
    expect(() => promiseMeasure('position', { games: 1, position: 'K' })).toThrow(/position promise/);
    expect(promiseMeasure('position', { games: 3, position: 'TE', threshold: 9 })).toEqual({ games: 3, position: 'TE' });
    expect(promiseMeasure('start', { games: 3 })).toEqual({});
    expect(talkRequestOf(5, 'playing_time:promise:snap_share', { games: 3, snapPct: 60 })?.promise).toEqual({ type: 'snap_share', measure: { games: 3, threshold: 0.6 } });
    expect(talkRequestOf(5, 'playing_time:promise:touches', { games: 2, perGame: 12 })?.promise?.measure).toEqual({ games: 2, threshold: 12 });
    expect(talkRequestOf(5, 'role_definition:promise:position', { games: 1, position: 'S' })?.promise?.measure).toEqual({ games: 1, position: 'S' });
  });
});

describe('usage in a live career', () => {
  it('seat games file every world player\'s snaps; usage promises are judged once their games are played', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = headCoach(world, seat);
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    const roster = new Set(world.rosters.get(seat) ?? []);
    const say = (playerId: number, typeId: string, type: 'snap_share' | 'touches' | 'targets' | 'position', measure: object) =>
      y.talkTo({ playerId, typeId, approach: 'direct', promise: { type, measure } });

    let weeks = 0;
    while (participationOf(world).games.length < 1 && weeks++ < 6) y.delegateWeek();
    const first = participationOf(world).games;
    expect(first.length).toBe(1);
    const g0 = first[0]!;
    const slotOf = new Map(rosterStandings(world, seat).map((p) => [p.id, p.slot] as const));
    const top = (f: (p: typeof g0.players[number]) => number, slot: string) => [...g0.players].filter((p) => slotOf.get(p.id) === slot).sort((a, b) => f(b) - f(a) || a.id - b.id)[0]!;
    const wr = top((p) => p.off, 'WR');
    const rb = top((p) => p.carries, 'RB');
    const lb = top((p) => p.def, 'LB');
    expect(wr.off / g0.teamSnaps.off).toBeGreaterThan(0.05);
    expect(positionShare(playerGamesSince(world, seat, wr.id, null), 'WR')).toBeGreaterThan(0.5);

    // The meeting screen starts the sizes from the subject's last game.
    expect(careerMeeting(y, wr.id)?.promiseStart).toMatchObject({ snapPct: Math.max(5, Math.round((wr.off / g0.teamSnaps.off) * 20) * 5), games: 1, position: 'WR' });

    // Promises after game one: a share he reached, touches a back will not reach, a linebacker at quarterback.
    say(wr.id, 'playing_time', 'snap_share', { games: 2, threshold: 0.05 });
    say(rb.id, 'playing_time', 'touches', { games: 1, threshold: 200 });
    say(lb.id, 'role_definition', 'position', { games: 1, position: 'QB' });
    const s = playerTalksState(world);
    expect(s.promises.map((p) => p.status)).toEqual(['open', 'open', 'open']);

    for (let i = 0; i < 6 && (participationOf(world).games.length < 3 || s.promises.some((p) => p.status === 'open')); i++) y.delegateWeek();
    const games = participationOf(world).games;
    expect(games.length).toBeGreaterThanOrEqual(3);
    for (const g of games) {
      expect(g.teamId).toBe(seat);
      expect(g.teamSnaps.off).toBeGreaterThan(30);
      expect(g.teamSnaps.def).toBeGreaterThan(30);
      // Eleven men a snap: the players' unit snaps add up to eleven times the team's.
      expect(g.players.reduce((a, p) => a + p.off, 0)).toBe(11 * g.teamSnaps.off);
      expect(g.players.reduce((a, p) => a + p.def, 0)).toBe(11 * g.teamSnaps.def);
      for (const p of g.players) expect(world.people.has(p.id)).toBe(true);
      expect(g.players.some((p) => roster.has(p.id))).toBe(true);
    }
    const status = new Map(s.promises.map((p) => [p.type, p.status] as const));
    const ok = (want: string, got: string | undefined) => expect(got === 'void' || got === 'left' ? want : got).toBe(want);
    ok('kept', status.get('snap_share'));
    ok('broken', status.get('touches'));
    ok('broken', status.get('position'));
    expect(promiseWords(s.promises[0]!)).toMatch(/5% of the snaps on his side of the ball over his team's next 2 games/);

    // Kept in the world's state, and the next season keeps last season's games only.
    expect(world.systemState.get(PARTICIPATION_KEY)).toBeTruthy();
    const store = world.systemState.get(PARTICIPATION_KEY) as ParticipationStore;
    expect(JSON.parse(JSON.stringify(store)).games.length).toBe(store.games.length);
  });
});
