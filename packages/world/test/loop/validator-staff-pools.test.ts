// Marlon 2026-11-30: every played past of two seasons or more failed its checks twice with "population pool
// staff_pool:pos:<chair> is empty" (general manager, strength staff, clinicians, analytics, game management;
// from three seasons the owner, athletic director and president pools too). Since PR 611 the past runs the
// off-ladder step, whose per-chair pools hold people between jobs in that chair. A leaver goes to the pool and
// his chair opens; open chairs take from the pool first, so the pool is empty at nearly every season point.
// An empty one means everyone who held the chair is working again, not that a population ran dry: a chair
// with nobody in its pool is filled by a newcomer from the people generator (OL-03). X10.3.2's "no population
// pool empty" is about the populations (X11.2.3); for the off-ladder chairs the real failure is a seat left
// open, and the validator now checks that instead.
import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);

/** A world with the real coach, roster and off-ladder steps, as the new-game past binds them (living world). */
function build(seedHex: string, size: 'small' | 'standard', seasons: number, seedStep = 0) {
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy() };
  const world = loop.createWorld({
    setup: setup({ seedHex, size, historySeasons: seasons }), content, names: NAMES, seedStep,
    eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES, ...turnover.OFF_LADDER_EVENT_TYPES],
  });
  const pro = world.teams.filter((t) => turnover.levelOfTeam(world, t.id) === 'pro').length;
  const col = world.teams.length - pro;
  const systems = loop.systemsFrom({
    games: loop.gamesStep(testSchedule, testGamePort()), leaving: loop.leavingStep(),
    cohorts: loop.cohortStep({
      scale: (x) => ({ topCollegeTeams: col, draftedCount: pro * (PRO_LOOKUP(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: turnover.coachEntrants(x), retiredWouldBeCoaches: 0 }),
      names: NAMES, positionMix: content.levels.pro.rosterMix, homeRegion: () => 'region',
    }),
    development: turnover.developmentStep(binding),
    moves: turnover.movesStep(binding, turnover.rosterMovesStep(binding), { offLadder: { names: NAMES } }),
  }, 'test: not bound');
  return { world, systems, plan: { seasons, schedule: testSchedule } };
}

const staffPoolFailures = (failures: readonly string[]) => failures.filter((f) => f.includes(turnover.STAFF_POOL_PREFIX));
const emptyStaffPools = (w: loop.LiveWorld) => Object.entries(w.seasons.at(-1)!.pools).filter(([n, size]) => n.startsWith(turnover.STAFF_POOL_PREFIX) && size === 0).map(([n]) => n);

describe('the validator and the off-ladder staff pools (Marlon 2026-11-30: a 2-season past failed twice)', { timeout: 600_000 }, () => {
  const runs: { label: string; world: loop.LiveWorld; v: loop.ValidationResult }[] = [];
  for (const size of ['small', 'standard'] as const) {
    for (const seasons of [2, 3, 6]) {
      for (const seedHex of ['00000000000000a7', '0000000000c0ffee']) {
        const b = build(seedHex, size, seasons);
        loop.runHistory(b.world, b.systems, b.plan);
        runs.push({ label: `${size} ${seasons} seasons ${seedHex}`, world: b.world, v: loop.validateHistory(b.world) });
      }
    }
  }

  it('reaches the case that failed: per-chair pools empty at the last season point while the chairs are held', () => {
    // Without this the test would pass for the wrong reason (no pool ever drained).
    const drained = runs.filter((r) => emptyStaffPools(r.world).length > 0);
    expect(drained.length).toBe(runs.length);
    for (const r of runs) {
      const open = [...r.world.offLadder.values()].filter((s) => loop.isActive(r.world, s.teamId) && s.holderPersonId === null);
      expect(open.map((s) => `${r.label}: seat ${s.seatId} ${s.positionId}`)).toEqual([]);
    }
  });

  it('does not fail a history because a between-jobs staff pool is empty', () => {
    expect(runs.flatMap((r) => staffPoolFailures(r.v.failures).map((f) => `${r.label}: ${f}`))).toEqual([]);
  });

  it('still fails a history whose population pool is empty (X10.3.2)', () => {
    const r = runs[0]!;
    const w = r.world;
    const last = w.seasons.at(-1)!;
    const name = Object.keys(last.pools).find((n) => !n.startsWith(turnover.STAFF_POOL_PREFIX) && last.pools[n]! > 0)!;
    expect(name).toBeDefined();
    w.seasons[w.seasons.length - 1] = { ...last, pools: { ...last.pools, [name]: 0 } };
    try {
      expect(loop.validateHistory(w).failures).toContain(`population pool ${name} is empty`);
    } finally {
      w.seasons[w.seasons.length - 1] = last;
    }
  });

  it('fails a history that leaves an off-ladder chair open at an active club, and names the chair', () => {
    const w = runs[0]!.world;
    const seat = [...w.offLadder.values()].sort((a, b) => a.seatId - b.seatId).find((s) => loop.isActive(w, s.teamId) && s.holderPersonId !== null && s.holderPersonId !== w.userPersonId)!;
    w.offLadder.set(seat.seatId, { ...seat, holderPersonId: null, holderSince: null });
    try {
      const f = loop.validateHistory(w).failures;
      expect(f.some((x) => x.includes(`seat ${seat.seatId}`) && x.includes(seat.positionId))).toBe(true);
    } finally {
      w.offLadder.set(seat.seatId, seat);
    }
  });

  it('buildWithHistory no longer redoes a past only because a staff pool drained', () => {
    const tries: number[] = [];
    const built = loop.buildWithHistory((step) => { tries.push(step); return build('00000000000000a7', 'small', 2, step); });
    expect(staffPoolFailures(built.firstTryFailures)).toEqual([]);
    expect(staffPoolFailures(built.validation.failures)).toEqual([]);
  });
});
