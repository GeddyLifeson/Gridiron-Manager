// The user's draft board and signing list through the front office (gmPolicy `user`, M3.6.2, L5.2.1): with final
// say his list is the club's; without it his order is a voice blended at the general manager's weight.
import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import * as compliance from '../../src/compliance/index.ts';

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);

function build(user: () => turnover.UserBoards | null) {
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy({ user }) };
  const w = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: turnover.TURNOVER_EVENT_TYPES });
  const pro = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').length;
  const col = w.teams.length - pro;
  const sys = loop.systemsFrom({
    games: loop.gamesStep(testSchedule, testGamePort()), leaving: loop.leavingStep(),
    cohorts: loop.cohortStep({
      scale: () => ({ topCollegeTeams: col, draftedCount: pro * (PRO_LOOKUP(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: 0, retiredWouldBeCoaches: 0 }),
      names: NAMES, positionMix: content.levels.pro.rosterMix, homeRegion: () => 'region', kinds: ['recruit_class', 'college_walk_on', 'pro_entry_pool'],
    }),
    development: turnover.developmentStep(binding), moves: turnover.rosterMovesStep(binding),
  }, 'test: not bound');
  return { w, sys, binding };
}

/** Moves of one kind this season, in the order the step made them: [team, person]. */
const movesOf = (w: loop.LiveWorld, from: number, type: string, kind?: string): [number, number][] =>
  w.log.rows().slice(from).filter((e) => e.type === type && (kind === undefined || e.payload.kind === kind))
    .map((e) => [e.payload.team as number, e.subjects[0]!.id]);

/** Every move by `teamId` took the first name on `list` nobody had taken before it. */
function followsList(moves: readonly [number, number][], teamId: number, list: readonly number[]): boolean {
  const taken = new Set<number>();
  for (const [t, id] of moves) {
    if (t === teamId) {
      const first = list.find((x) => !taken.has(x));
      if (first !== undefined && first !== id) return false;
    }
    taken.add(id);
  }
  return true;
}

describe('the user lists in the offseason moves (gmPolicy user)', () => {
  it('previews the draft the moves step runs: the same order and pool', () => {
    let boards: turnover.UserBoards | null = null;
    const g = build(() => boards);
    loop.runSeason(g.w, g.sys, testSchedule);
    const pre = turnover.draftPreview(g.w, g.binding, 'pro')!;
    expect(pre).not.toBeNull();
    const seat = pre.selections[3]!.ownerClubId;
    // His board: the pool in reverse, so it disagrees with every general manager's own order.
    const board = [...pre.pool].reverse();
    boards = { teamId: seat, draft: { order: board, mode: 'decide' } };
    const from = g.w.log.rows().length;
    loop.runWeek(g.w, g.sys);
    expect(turnover.draftPreview(g.w, g.binding, 'pro')).toBeNull(); // the moves ran
    const picks = movesOf(g.w, from, turnover.PLAYER_DRAFTED);
    const drafted = g.w.log.rows().slice(from).filter((e) => e.type === turnover.PLAYER_DRAFTED);
    // The order is the preview's: overall pick n went to the club the preview put at n, or to whoever that pick
    // was traded to during the draft (DT-01: AI clubs trade among themselves; the user's club never does here).
    const owner = new Map(pre.selections.map((sel) => [sel.pickId, sel.ownerClubId]));
    for (const t of g.w.log.rows().slice(from).filter((e) => e.type === turnover.DRAFT_PICK_TRADED)) {
      expect([t.payload.team, t.payload.withTeam]).not.toContain(seat);
      owner.set(pre.selections[(t.payload.overall as number) - 1]!.pickId, t.payload.team as number);
      for (const id of String(t.payload.gave).split(',')) owner.set(id, t.payload.withTeam as number);
    }
    drafted.forEach((e) => expect(e.payload.team).toBe(owner.get(pre.selections[(e.payload.overall as number) - 1]!.pickId)));
    expect(drafted.filter((e) => !pre.pool.includes(e.subjects[0]!.id))).toEqual([]);
    // With final say every one of his picks is the top of his board still there.
    expect(picks.some(([t]) => t === seat)).toBe(true);
    expect(followsList(picks, seat, board)).toBe(true);
  });

  it('signs the first free agent on his list that is still there, with final say on signings', () => {
    let boards: turnover.UserBoards | null = null;
    const g = build(() => boards);
    for (let i = 0; i < 2; i++) loop.runSeason(g.w, g.sys, testSchedule);
    const fa = turnover.freeAgentPreview(g.w);
    expect(fa.length).toBeGreaterThan(0);
    const seat = g.w.teams.find((t) => turnover.levelOfTeam(g.w, t.id) === 'pro')!.id;
    const list = [...fa].reverse();
    boards = { teamId: seat, signings: { order: list, mode: 'decide' } };
    const from = g.w.log.rows().length;
    loop.runWeek(g.w, g.sys);
    // The market's signings (C8), not the street signings after the cutdown, which the street hook decides.
    const market = new Set(fa);
    const signed = movesOf(g.w, from, turnover.PLAYER_SIGNED, 'free_agent').filter(([, id]) => market.has(id));
    expect(signed.some(([t]) => t === seat)).toBe(true);
    // Players who retired before the market opened (D8.4.1, same step) were never there to sign.
    const stillPlaying = list.filter((id) => g.w.status.get(id) === 'active' && !g.w.outOfFootballSince.has(id));
    expect(followsList(signed, seat, stillPlaying)).toBe(true);
  });

  it('logs the user\'s early contacts as his own acts in the L8.2.5 pipeline when the market opens (TM-01)', () => {
    let boards: turnover.UserBoards | null = null;
    const g = build(() => boards);
    loop.runSeason(g.w, g.sys, testSchedule);
    const seat = turnover.draftPreview(g.w, g.binding, 'pro')!.selections[0]!.ownerClubId;
    const other = g.w.teams.find((t) => t.id !== seat && turnover.levelOfTeam(g.w, t.id) === 'pro')!.id;
    const user = g.w.rosters.get(seat)![0]!;
    const target = g.w.rosters.get(other)![0]!;
    g.w.userPersonId = user;
    boards = { teamId: seat, earlyContacts: [target] };
    const before = (g.w.systemState.get(compliance.COMPLIANCE_KEY) as { log: readonly { actor: { personId: number }; classId: string; knew: readonly number[] }[] } | undefined)?.log.length ?? 0;
    loop.runWeek(g.w, g.sys);
    const log = (g.w.systemState.get(compliance.COMPLIANCE_KEY) as { log: readonly { actor: { personId: number }; classId: string; knew: readonly number[] }[] }).log;
    const mine = log.slice(before).filter((r) => r.actor.personId === user);
    expect(mine.length).toBe(1);
    expect(mine[0]!.knew).toEqual([user, target]);
  });

  it('leaves the world as it was when the user has no lists (history and off-screen hashes hold)', () => {
    const a = build(() => null), b = build(() => null);
    for (let i = 0; i < 2; i++) { loop.runSeason(a.w, a.sys, testSchedule); loop.runSeason(b.w, b.sys, testSchedule); }
    expect(loop.worldHash(a.w)).toBe(loop.worldHash(b.w));
  });
});

describe('blendCoachRank (K7.1.1 rule 3, M3.6.2 rule 2)', () => {
  it('keeps the general manager order at weight 0 and the coach order at weight 1', () => {
    expect(turnover.blendCoachRank([1, 2, 3, 4], [4, 3], 0)).toEqual([1, 2, 3, 4]);
    expect(turnover.blendCoachRank([1, 2, 3, 4], [4, 3], 1)).toEqual([4, 1, 3, 2]);
  });
  it('moves the coach\'s man up partway at a middle weight and ranks only players still on the board', () => {
    // 4 is fourth for the general manager, first for the coach: blended place 0.5 x 4 + 0.5 x 1 = 2.5.
    expect(turnover.blendCoachRank([1, 2, 3, 4], [9, 4], 0.5)).toEqual([1, 2, 4, 3]);
  });
});
