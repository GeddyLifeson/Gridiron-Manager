// The game day record in the career (play/game-day.ts): kept once per game, carried into the week, and saved
// with the world's system state rows (the live-world save).
import { describe, expect, it } from 'vitest';
import { seedFromHex } from '@gm/engine-core';
import { systemStateFromRows, systemStateRows } from '@gm/schema';
import type { loop } from '@gm/world';
import { gameday } from '@gm/career';
import { gameFrame, play } from '../../src/index.ts';

const world = (): loop.LiveWorld => ({ seed: seedFromHex('0011223344556677'), systemState: new Map(), week: 5 }) as unknown as loop.LiveWorld;

function fakeGame() {
  const g = { events: [] as { type: string }[], final: false, userSide: 0 as 0 | 1, period: 1, score: [0, 0] as [number, number], gameId: 11, rules: { id: 'pro_2026' }, geometry: {} as never, params: {} as never,
    streams: () => { let i = 0; return { name: 'coachAI', draws: 0, nextU32: () => 0, uniform: () => ((i++ * 0.37) % 1) }; },
    situation() { return { period: g.period, score: g.score }; } };
  return g;
}

/** A played frame: kickoff, halftime, a win, a proud talk, the first day-after option, and the news conference skipped. */
function playedRecord(skip: boolean): gameFrame.FrameRecord {
  const g = fakeGame();
  const f = gameFrame.frameForSession(g as never);
  f.send({ type: 'pregame.run_to_kickoff' });
  g.period = 3; f.send({ type: 'halftime.end' });
  g.score = [21, 10]; g.final = true;
  expect(f.send({ type: 'postgame.talk', tone: 'proud', points: [], callouts: [] })).toBe(true);
  expect(f.send({ type: 'postgame.day_after', choice: f.view().choices.dayAfter[0]! } as never)).toBe(true);
  if (skip) f.send({ type: 'postgame.skip_media' });
  return f.record();
}

describe('game day record in the career', () => {
  it('keeps each game once and carries morale, credibility, recovery and acts into the week', () => {
    const w = world();
    const r = playedRecord(true);
    expect(play.appendGameDay(w, r, { seasonYear: 2026, week: 5 })).toBe(true);
    expect(play.appendGameDay(w, r, { seasonYear: 2026, week: 5 })).toBe(false);
    const c = play.gameDayCarry(w, 2026);
    expect(c.games).toBe(1);
    expect(c.moraleZ).toBeCloseTo(r.effects.moraleZ, 12);
    expect(c.moraleZ).not.toBe(0);
    expect(c.credibility).toBeCloseTo(r.effects.credibilityDelta, 12);
    expect(c.recoveryDays).toBe(r.effects.recoveryDays);
    expect(c.acts).toBe(1);
    expect(play.gameDayCarry(w, 2027).games).toBe(0);
    expect(play.gameDayOf(w, '11')?.postgame.talk?.tone).toBe('proud');
  });

  it('rides in the save: the system state rows give back the same record', () => {
    const w = world();
    play.appendGameDay(w, playedRecord(false), { seasonYear: 2026, week: 5 });
    const back = systemStateFromRows(systemStateRows(w.systemState));
    expect(JSON.stringify(back.get(play.GAMEDAY_KEY))).toBe(JSON.stringify(w.systemState.get(play.GAMEDAY_KEY)));
  });
});

describe('game day effects on the real people', () => {
  const COACH = 900, TEAM = 7;
  const peopleWorld = (): loop.LiveWorld => {
    const people = new Map([101, 102, 103, 104, 500, COACH].map((id) => [id, { id, birthDate: { seasonYear: 2003, dayIndex: 10 }, traitBlock: { facets: { competitiveness: 50 } } }]));
    return {
      seed: seedFromHex('0011223344556677'), systemState: new Map(), week: 5, date: { seasonYear: 2026, dayIndex: 40 },
      people, rosters: new Map([[TEAM, [101, 102, 103]]]), jobs: new Map([[1, { teamId: TEAM, holderPersonId: 500 }], [2, { teamId: TEAM, holderPersonId: COACH }]]),
    } as unknown as loop.LiveWorld;
  };
  const rec = (over: Partial<gameFrame.FrameRecord['effects']>, callouts: string[] = []): gameFrame.FrameRecord => {
    const base = playedRecord(true);
    const talk = base.postgame.talk ? { ...base.postgame.talk, effect: { ...base.postgame.talk.effect, callouts: callouts.map((playerId) => ({ playerId, tie: 50, effortZ: 0 })) } } : null;
    return { ...base, postgame: { ...base.postgame, talk }, effects: { ...base.effects, recognitions: [], media: [], ...over } };
  };
  const rel = (w: loop.LiveWorld, holder: number) => (w.systemState.get('career.relationships') as { records: Record<string, { trust: number; respect: number; memories: { kind: string; witnesses: number[] }[] }> } | undefined)?.records[`${holder}:${COACH}`];

  it('a game ball to a player and to an assistant lands as praise on their record of the coach; a unit or a stranger is skipped', () => {
    const w = peopleWorld();
    const r = rec({ recognitions: [
      { receiver: '101', kind: 'player', gain: 0.06, reason: 'two sacks' },
      { receiver: '500', kind: 'assistant', gain: 0.02, reason: 'the plan' },
      { receiver: 'oline', kind: 'unit', gain: 0, reason: 'run game' },
      { receiver: '104', kind: 'player', gain: 0.06, reason: 'not on the roster' },
    ] });
    expect(play.applyGameDayPeople(w, r, { coachId: COACH, teamId: TEAM })).toEqual({ applied: 2, skipped: 2 });
    const p = rel(w, 101)!; const a = rel(w, 500)!;
    expect(p.memories.map((m) => m.kind)).toEqual(['praise']);
    expect(a.memories.map((m) => m.kind)).toEqual(['praise']);
    const fresh = rel(peopleWorld(), 101);
    expect(fresh).toBeUndefined();
    // praise moves trust and respect half each: 6 points split 3 and 3 over the starting record.
    expect(p.trust - a.trust).toBeCloseTo((0.06 - 0.02) * 100 * 0.5, 9);
    expect(rel(w, 104)).toBeUndefined();
    // Applied once per game.
    expect(play.applyGameDayPeople(w, r, { coachId: COACH, teamId: TEAM })).toEqual({ applied: 0, skipped: 0 });
  });

  it('criticising a named player in the news conference is a public callout the room witnesses; protecting him is praise', () => {
    const w = peopleWorld();
    const r = rec({ media: [
      { kind: 'public_standing', sign: 1 }, { kind: 'player_trust', playerId: '102', sign: -1 }, { kind: 'room_memory', playerId: '102' },
      { kind: 'player_trust', playerId: '103', sign: 1 }, { kind: 'player_trust', playerId: null, sign: 1 },
    ] }, ['101']);
    expect(play.applyGameDayPeople(w, r, { coachId: COACH, teamId: TEAM })).toEqual({ applied: 3, skipped: 0 });
    const c = rel(w, 102)!;
    expect(c.memories[0]!.kind).toBe('public_callout');
    expect(c.memories[0]!.witnesses).toEqual([101, 103]);
    expect(rel(w, 101)!.memories[0]!.kind).toBe('public_callout');
    expect(rel(w, 103)!.memories[0]!.kind).toBe('praise');
    expect(c.trust).toBeLessThan(rel(w, 103)!.trust);
  });

  it("the frame's talks go into the locker room's queue for this game; a talk not given leaves the queue alone", () => {
    const w = peopleWorld();
    const theme = gameday.PREGAME_THEMES[0]!;
    play.queueTalks(w, { pregame: theme });
    const r = playedRecord(true);
    const q = play.frameTalksToRoom(w, r);
    expect(q.postgame).toBe('proud');
    expect(q.pregame).toBe(theme);
  });

  it('a pregame talk taken on the frame is scored by the room and queued, so the talk after the game is the same one', () => {
    const w = peopleWorld();
    const theme = gameday.PREGAME_THEMES[0]!;
    const t = play.pregameTalkFocus(w, TEAM, theme, false);
    expect(t.untilGameMin).toBe(gameday.pregameDecayGameMin());
    expect(play.lockerRoomState(w).queued.pregame).toBe(theme);
    expect(() => play.pregameTalkFocus(w, TEAM, 'no_such' as never, false)).toThrow();
  });
});
