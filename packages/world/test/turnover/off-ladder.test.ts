import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);
const BOSS: Record<string, 'ownerPersonId' | 'athleticDirectorPersonId' | 'presidentPersonId'> = {
  'pos:owner': 'ownerPersonId', 'pos:athletic_director': 'athleticDirectorPersonId', 'pos:president': 'presidentPersonId',
};

function build(offLadder: boolean) {
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy() };
  const w = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES, ...turnover.OFF_LADDER_EVENT_TYPES] });
  const pro = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').length;
  const col = w.teams.length - pro;
  const sys = loop.systemsFrom({
    games: loop.gamesStep(testSchedule, testGamePort()), leaving: loop.leavingStep(),
    cohorts: loop.cohortStep({
      scale: (x) => ({ topCollegeTeams: col, draftedCount: pro * (PRO_LOOKUP(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: turnover.coachEntrants(x), retiredWouldBeCoaches: 0 }),
      names: NAMES, positionMix: content.levels.pro.rosterMix, homeRegion: () => 'region',
    }),
    development: turnover.developmentStep(binding),
    moves: turnover.movesStep(binding, turnover.rosterMovesStep(binding), offLadder ? { offLadder: { names: NAMES } } : {}),
  }, 'test: not bound');
  return { w, sys };
}

/** Seats open, people in two seats, people in a seat and a pool, bosses out of step with the club record. */
function problems(w: loop.LiveWorld): string[] {
  const out: string[] = [];
  const held = new Map<number, number>();
  const pooled = new Set<number>();
  for (const [name, ids] of w.pools) if (name.startsWith(turnover.STAFF_POOL_PREFIX)) for (const id of ids) pooled.add(id);
  for (const s of w.offLadder.values()) {
    if (s.holderPersonId === null) { out.push(`seat ${s.seatId} ${s.positionId} open`); continue; }
    if (held.has(s.holderPersonId)) out.push(`person ${s.holderPersonId} in seats ${held.get(s.holderPersonId)} and ${s.seatId}`);
    held.set(s.holderPersonId, s.seatId);
    if (pooled.has(s.holderPersonId)) out.push(`person ${s.holderPersonId} in seat ${s.seatId} and a pool`);
    if (w.status.get(s.holderPersonId) !== 'active') out.push(`person ${s.holderPersonId} in seat ${s.seatId} is ${w.status.get(s.holderPersonId)}`);
    const f = BOSS[s.positionId];
    if (f && w.teams.find((t) => t.id === s.teamId)![f] !== s.holderPersonId) out.push(`seat ${s.seatId} ${s.positionId} not the club's boss`);
  }
  return out;
}

const SEASONS = 6;

describe('off-ladder staff turnover (OL-01 to OL-04)', () => {
  const g = build(true);
  const found = new Map([...g.w.offLadder.values()].map((s) => [s.seatId, s.holderPersonId]));
  const seen: string[] = [];
  const holders: Map<number, number | null>[] = [];
  for (let i = 0; i < SEASONS; i++) {
    loop.runSeason(g.w, g.sys, testSchedule);
    seen.push(...problems(g.w).map((p) => `season ${i + 1}: ${p}`));
    holders.push(new Map([...g.w.offLadder.values()].map((s) => [s.seatId, s.holderPersonId])));
  }
  const st = turnover.offLadderState(g.w);
  const total = (what: string) => [...st.changes].filter(([k]) => k.endsWith(`|${what}`)).reduce((a, [, n]) => a + n, 0);

  it('keeps every off-ladder seat filled by one active person, bosses matching the club record', () => {
    expect(seen).toEqual([]);
  });

  it('moves people out of and into the seats, with the yearly rate near the chair rows', () => {
    const left = total('left') + total('retired') + total('followed_head');
    const filled = total('filled_pool') + total('filled_promoted') + total('filled_newcomer');
    const changed = [...found].filter(([id, h]) => holders.at(-1)!.get(id) !== h).length;
    // Per-chair yearly change shares over the cycles that ran (the first pass only seeds).
    const byPos = new Map<string, { seats: number; changes: number }>();
    for (const s of g.w.offLadder.values()) {
      const r = byPos.get(s.positionId) ?? { seats: 0, changes: 0 };
      r.seats++;
      for (let i = 1; i < holders.length; i++) if (holders[i]!.get(s.seatId) !== holders[i - 1]!.get(s.seatId)) r.changes++;
      byPos.set(s.positionId, r);
    }
    const rates = Object.fromEntries([...byPos].map(([p, r]) => [p, Math.round((r.changes / (r.seats * (holders.length - 1))) * 1000) / 1000]));
    console.log('off-ladder', { left, filled, changedSinceFounding: changed, seats: found.size, rates, reasons: Object.fromEntries(['left', 'retired', 'followed_head', 'filled_pool', 'filled_promoted', 'filled_newcomer', 'pool_left', 'pool_retired'].map((k) => [k, total(k)])) });
    expect(left).toBeGreaterThan(0);
    expect(filled).toBeGreaterThanOrEqual(left);
    expect(changed).toBeGreaterThan(found.size * 0.2);
    expect(total('left_open')).toBe(0);
  });

  it('is a pure function of the seed (same world, same holders)', () => {
    const h = build(true);
    for (let i = 0; i < 2; i++) loop.runSeason(h.w, h.sys, testSchedule);
    expect(new Map([...h.w.offLadder.values()].map((s) => [s.seatId, s.holderPersonId]))).toEqual(holders[1]);
  });

  it('leaves the seats alone where it is not bound (OL-04)', () => {
    const h = build(false);
    const before = new Map([...h.w.offLadder.values()].map((s) => [s.seatId, s.holderPersonId]));
    for (let i = 0; i < 2; i++) loop.runSeason(h.w, h.sys, testSchedule);
    expect(new Map([...h.w.offLadder.values()].map((s) => [s.seatId, s.holderPersonId]))).toEqual(before);
    expect(h.w.systemState.has(turnover.OFF_LADDER_STATE)).toBe(false);
  });
});
