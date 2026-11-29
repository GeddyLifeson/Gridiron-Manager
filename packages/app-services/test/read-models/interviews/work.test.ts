import { describe, expect, it } from 'vitest';
import { interviews } from '@gm/career';
import { seedFromNumber } from '@gm/engine-core';
import { resolveRuleSet } from '@gm/rules-data';
import { turnover, type loop } from '@gm/world';
import { kneelOut } from '../../../src/teaching/drills.ts';
import { savedGrades, sitHost } from '../../../src/read-models/interviews/sit.ts';
import { chairRules, kneelSheet, markSheet, sheetKey, teachingRulesOf } from '../../../src/read-models/interviews/work.ts';

// A head coach interview in a stub save: the in-room game-management sheet is marked by the school's exact
// kneel arithmetic over the chair's own rule set (pro_2026).
const SEAT = 70;
const opening: interviews.Opening = { seatId: SEAT, positionId: 'pos:head_coach', rung: 7, group: 'head', side: 'any', level: 'pro' };
function stubWorld(): loop.LiveWorld {
  const slate = interviews.slate(opening, []).map((q) => q.id);
  const app: turnover.UserApplication = { seatId: SEAT, teamId: 2, season: 2027, stage: 'interview', opening, panel: [8], slate, answers: {}, practical: {}, dueTick: 9 };
  const state: turnover.UserJobsState = { tick: 1, held: [], applications: [app] };
  return {
    seed: seedFromNumber(20261129), userPersonId: 1, date: { seasonYear: 2027, dayIndex: 10 },
    competitions: [{ id: 1, level: 'pro', ruleSetId: 'pro_2026', teamIds: [2] }],
    people: new Map<number, unknown>([[8, { name: { first: 'Pat', last: 'Owner' } }]]), teams: [{ id: 2, identity: { name: 'Eastport' } }],
    jobs: new Map([[SEAT, { id: SEAT, teamId: 2, rung: 7, catalogueId: 'none', positionId: 'pos:head_coach', holderPersonId: null }]]),
    systemState: new Map<string, unknown>([[turnover.USER_JOBS_KEY, state]]),
  } as unknown as loop.LiveWorld;
}

describe('in-room game-management sheet (head coach interview)', () => {
  const rules = teachingRulesOf(resolveRuleSet('pro_2026'));

  it('reads the chair rule set and draws the same sheet for the same chair', () => {
    const w = stubWorld();
    expect(chairRules(w, 2)).toEqual(rules);
    expect(chairRules(w, 99)).toBeNull();
    const a = kneelSheet(w, SEAT, 2027, rules);
    expect(a).toEqual(kneelSheet(w, SEAT, 2027, rules));
    expect(a.items).toHaveLength(6);
    for (const x of a.items) {
      expect(x.clockS).toBeGreaterThanOrEqual(20);
      expect(x.clockS).toBeLessThanOrEqual(160);
      expect(x.opponentTimeouts).toBeLessThanOrEqual(rules.timeoutsPerHalf);
      expect(x.pastTwoMinute).toBe(x.clockS <= 120);
    }
    expect(sheetKey(a, rules)).toEqual(a.items.map((x) => kneelOut(x, rules).canKneelOut));
  });

  it('marks against the exact key; a blank is wrong', () => {
    const w = stubWorld();
    const s = kneelSheet(w, SEAT, 2027, rules);
    const key = sheetKey(s, rules);
    expect(markSheet(s, rules, key).every((x) => x.correct)).toBe(true);
    expect(markSheet(s, rules, key.map((k) => !k)).some((x) => x.correct)).toBe(false);
    expect(markSheet(s, rules, []).some((x) => x.correct)).toBe(false);
  });

  it('the host offers the sheet only for in-room tasks, records the grade once, and sends it with the interview', () => {
    const w = stubWorld();
    const h = sitHost(w);
    expect(h.work('board_work')).toBeNull();
    const s = h.work('game_management')!;
    expect(s.items).toHaveLength(6);
    const key = sheetKey(s, rules);
    const answers = key.map((k, i) => (i === 0 ? !k : k));
    expect(h.handIn('game_management', answers)).toEqual({ ok: true, grade: 5 / 6 });
    expect(savedGrades(w, SEAT)).toEqual({ game_management: 5 / 6 });
    expect(h.work('game_management')).toBeNull();
    expect(h.handIn('game_management', key).ok).toBe(false);
    expect(h.view()!.tasks.find((t) => t.id === 'game_management')!.grade).toBe('excellent');
    for (const q of h.view()!.questions) h.act({ kind: 'decline', questionId: q.id });
    expect(h.act({ kind: 'submit' }).ok).toBe(true);
    expect(turnover.userJobsOf(w).applications[0]!.practical).toEqual({ game_management: 5 / 6 });
  });
});
