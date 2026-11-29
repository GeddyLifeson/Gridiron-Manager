import { describe, expect, it } from 'vitest';
import { interviews } from '@gm/career';
import { seedFromNumber } from '@gm/engine-core';
import { resolveRuleSet } from '@gm/rules-data';
import { turnover, type loop } from '@gm/world';
import { kneelOut } from '../../../src/teaching/drills.ts';
import { savedGrades, sitHost } from '../../../src/read-models/interviews/sit.ts';
import { league as leagueRules } from '@gm/rules-data';
import { INSTALL_ORDER, ROOM_TASKS, SHEET_COVERAGES, TECHNIQUE_GAP, chairContext, chairRules, fourthCell, itemKey, kneelSheet, markSheet, sheetKey, teachingRulesOf, workSheet, type SheetContext } from '../../../src/read-models/interviews/work.ts';
import { SHELL_BY_FAMILY } from '../../../src/teaching/film.ts';

// A head coach interview in a stub save: the in-room game-management sheet is marked by the school's exact
// kneel arithmetic over the chair's own rule set (pro_2026).
const SEAT = 70;
const opening: interviews.Opening = { seatId: SEAT, positionId: 'pos:head_coach', rung: 7, group: 'head', side: 'any', level: 'pro' };
function stubWorld(o: interviews.Opening = opening): loop.LiveWorld {
  const slate = interviews.slate(o, []).map((q) => q.id);
  const app: turnover.UserApplication = { seatId: SEAT, teamId: 2, season: 2027, stage: 'interview', opening: o, panel: [8], slate, answers: {}, practical: {}, dueTick: 9 };
  const state: turnover.UserJobsState = { tick: 1, held: [], applications: [app] };
  return {
    seed: seedFromNumber(20261129), userPersonId: 1, date: { seasonYear: 2027, dayIndex: 10 },
    competitions: [{ id: 1, level: 'pro', ruleSetId: 'pro_2026', leagueRulesId: 'pro_league_2026', teamIds: [2] }],
    people: new Map<number, unknown>([[8, { name: { first: 'Pat', last: 'Owner' } }]]), teams: [{ id: 2, identity: { name: 'Eastport' } }],
    jobs: new Map([[SEAT, { id: SEAT, teamId: 2, rung: 7, catalogueId: 'none', positionId: 'pos:head_coach', holderPersonId: null }]]),
    systemState: new Map<string, unknown>([[turnover.USER_JOBS_KEY, state]]), seasons: [], staffSeasons: [], status: new Map(),
    log: { ofType: () => [] }, // staff plan options read his background ties from the log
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
    expect(h.work('tag_reel')).toBeNull();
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

describe('in-room board work (head coach board, coordinator what-if)', () => {
  const rules = teachingRulesOf(resolveRuleSet('pro_2026'));

  it('every in-room task draws its full sheet, the same for the same chair, different by task', () => {
    const w = stubWorld();
    const ctx = chairContext(w, 2);
    for (const [task, n] of Object.entries(ROOM_TASKS)) {
      const s = workSheet(w, task, SEAT, 2027, rules, ctx)!;
      expect(s.items).toHaveLength(n);
      expect(s).toEqual(workSheet(w, task, SEAT, 2027, rules, ctx));
    }
    expect(workSheet(w, 'board_work', SEAT, 2027, rules, ctx)!.items.map((x) => x.kind)).toEqual(['protection', 'protection', 'shell', 'shell', 'fourth', 'fourth']);
    expect(workSheet(w, 'board_what_if', SEAT, 2027, rules, ctx)!.items.map((x) => x.kind)).toEqual(['kneel', 'kneel', 'protection', 'protection', 'shell', 'shell']);
    // game_management keeps the sheet it had before board work existed.
    expect(workSheet(w, 'game_management', SEAT, 2027, rules, ctx)).toEqual(kneelSheet(w, SEAT, 2027, rules));
    expect(workSheet(w, 'no_such_task', SEAT, 2027, rules, ctx)).toBeNull();
    // The fourth-down call needs the chair's rule set; rules sheets need its league rules; clock what-ifs need clock rules.
    expect(workSheet(w, 'board_work', SEAT, 2027, null, ctx)).not.toBeNull();
    expect(workSheet(w, 'board_work', SEAT, 2027, rules)).toBeNull();
    expect(workSheet(w, 'program_design', SEAT, 2027, rules, { ruleSet: ctx.ruleSet })).toBeNull();
    expect(workSheet(w, 'board_what_if', SEAT, 2027, null, ctx)).toBeNull();
  });

  it('keys: hot when rushers exceed blockers (F5.1.2), shell from the school table', () => {
    expect(itemKey({ id: 'p', kind: 'protection', blockers: 5, rushers: 6 }, null)).toBe(true);
    expect(itemKey({ id: 'p', kind: 'protection', blockers: 6, rushers: 6 }, null)).toBe(false);
    expect(itemKey({ id: 'p', kind: 'protection', blockers: 7, rushers: 5 }, null)).toBe(false);
    expect(itemKey({ id: 's', kind: 'shell', coverage: 'cover3', shell: 'one_high' }, null)).toBe(true);
    expect(itemKey({ id: 's', kind: 'shell', coverage: 'cover2', shell: 'one_high' }, null)).toBe(false);
    expect(itemKey({ id: 's', kind: 'shell', coverage: 'cover0', shell: 'zero_high' }, null)).toBe(true);
    expect(SHEET_COVERAGES).not.toContain('other');
    for (const c of SHEET_COVERAGES) expect(SHELL_BY_FAMILY[c]).not.toBeNull();
    // Draws stay in range across many chairs.
    const w = stubWorld();
    for (let seat = 1; seat <= 60; seat++) for (const x of workSheet(w, 'board_work', seat, 2027, rules, chairContext(w, 2))!.items) {
      if (x.kind === 'protection') { expect([5, 6, 7]).toContain(x.blockers); expect(x.rushers).toBeGreaterThanOrEqual(3); expect(x.rushers).toBeLessThanOrEqual(7); }
      if (x.kind === 'shell') expect(SHEET_COVERAGES).toContain(x.coverage);
    }
  });

  it('a coordinator hands in the what-if sheet; it is marked on the exact key and goes in with his interview', () => {
    const coord: interviews.Opening = { ...opening, positionId: 'pos:offensive_coordinator', rung: 6, group: 'coordinator', side: 'offense' };
    const w = stubWorld(coord);
    const h = sitHost(w);
    expect(h.work('board_work')).toBeNull();
    expect(h.work('game_plan')!.items).toHaveLength(6);
    const s = h.work('board_what_if')!;
    const key = sheetKey(s, rules);
    expect(h.handIn('board_what_if', key.map((k, i) => (i < 2 ? !k : k)))).toEqual({ ok: true, grade: 4 / 6 });
    expect(savedGrades(w, SEAT)).toEqual({ board_what_if: 4 / 6 });
    expect(h.work('board_what_if')).toBeNull();
    expect(markSheet(s, rules, key).every((x) => x.correct)).toBe(true);
  });

  it('a head coach candidate gets both the board and the clock sheet', () => {
    const h = sitHost(stubWorld());
    expect(h.work('board_work')!.items).toHaveLength(6);
    expect(h.work('game_management')!.items).toHaveLength(6);
  });
});

describe('answer keys for the rest of the graded work', () => {
  const pro = resolveRuleSet('pro_2026');
  const proLeague = leagueRules.resolveLeagueRules('pro_league_2026');
  const collegeLeague = leagueRules.resolveLeagueRules('college_league_2026');
  const ctx: SheetContext = { ruleSet: pro, league: proLeague };
  const rules = teachingRulesOf(pro);

  it('fourth down: the engine odds through the staff chart, and close calls are never drawn', () => {
    // Clear calls on the pro engine table (neutral state): goal-line go, long field goal range kick, deep own-end punt.
    expect(itemKey({ id: 'f', kind: 'fourth', yardsToGoal: 1, distance: 1 }, null, ctx)).toBe(true);
    expect(itemKey({ id: 'f', kind: 'fourth', yardsToGoal: 30, distance: 10 }, null, ctx)).toBe(false);
    expect(itemKey({ id: 'f', kind: 'fourth', yardsToGoal: 75, distance: 10 }, null, ctx)).toBe(false);
    expect(fourthCell(pro, 75, 10).model).toBe('punt');
    // No field goal is priced from past the book's range (the table's long band has no upper bound).
    expect(fourthCell(pro, 75, 10).options.map((o) => o.option)).not.toContain('field_goal');
    const w = stubWorld();
    for (let seat = 1; seat <= 25; seat++) for (const x of workSheet(w, 'board_work', seat, 2027, null, ctx)!.items) {
      if (x.kind !== 'fourth') continue;
      expect(x.distance).toBeGreaterThanOrEqual(1);
      expect(x.distance).toBeLessThanOrEqual(Math.min(10, x.yardsToGoal));
      expect(x.yardsToGoal).toBeLessThanOrEqual(80);
      expect(fourthCell(pro, x.yardsToGoal, x.distance).coachsCall).toBe(false);
    }
  });

  it('personnel, fits, install order and tendencies have exact keys', () => {
    expect(itemKey({ id: 'p', kind: 'personnel', backs: 1, tightEnds: 2, code: '12' }, null)).toBe(true);
    expect(itemKey({ id: 'p', kind: 'personnel', backs: 2, tightEnds: 1, code: '12' }, null)).toBe(false);
    expect(TECHNIQUE_GAP).toEqual({ 1: 'A', 3: 'B', 5: 'C', 7: 'C', 9: 'D' });
    expect(itemKey({ id: 'g', kind: 'fit', technique: 3, gap: 'B' }, null)).toBe(true);
    expect(itemKey({ id: 'g', kind: 'fit', technique: 3, gap: 'C' }, null)).toBe(false);
    expect(itemKey({ id: 'i', kind: 'install', first: 'first_second_down', then: 'third_down' }, null)).toBe(true);
    expect(itemKey({ id: 'i', kind: 'install', first: 'two_minute', then: 'third_down' }, null)).toBe(false);
    expect(itemKey({ id: 't', kind: 'tendency', situation: 'third_long', runs: 3, passes: 17, overPct: 80 }, null)).toBe(true);
    expect(itemKey({ id: 't', kind: 'tendency', situation: 'third_long', runs: 5, passes: 15, overPct: 80 }, null)).toBe(false);
    const w = stubWorld();
    for (let seat = 1; seat <= 40; seat++) {
      for (const task of ['tag_reel', 'tendency_report', 'teach_install', 'grade_snaps', 'game_plan']) {
        for (const x of workSheet(w, task, seat, 2027, rules, ctx)!.items) {
          if (x.kind === 'personnel') expect(x.backs + x.tightEnds).toBeLessThanOrEqual(5);
          if (x.kind === 'install') expect(INSTALL_ORDER[x.first]).not.toBe(INSTALL_ORDER[x.then]);
          if (x.kind === 'tendency') expect(x.passes * 100).not.toBe(x.overPct * (x.runs + x.passes));
        }
      }
    }
  });

  it('program, roster and draft items are keyed on the league rules file', () => {
    expect(itemKey({ id: 'w', kind: 'program', rule: 'work.ota_days', proposed: 10 }, null, ctx)).toBe(true);
    expect(itemKey({ id: 'w', kind: 'program', rule: 'work.ota_days', proposed: 11 }, null, ctx)).toBe(false);
    expect(itemKey({ id: 'w', kind: 'program', rule: 'work.season_padded_practices_max', proposed: 15 }, null, ctx)).toBe(false);
    expect(itemKey({ id: 'r', kind: 'roster', rule: 'offseason', count: 90, linemen: null }, null, ctx)).toBe(true);
    expect(itemKey({ id: 'r', kind: 'roster', rule: 'season', count: 54, linemen: null }, null, ctx)).toBe(false);
    // 48 active needs 8 offensive linemen; with 7 the limit is 47.
    expect(itemKey({ id: 'r', kind: 'roster', rule: 'gameday', count: 48, linemen: 8 }, null, ctx)).toBe(true);
    expect(itemKey({ id: 'r', kind: 'roster', rule: 'gameday', count: 48, linemen: 7 }, null, ctx)).toBe(false);
    expect(itemKey({ id: 'r', kind: 'roster', rule: 'practice_squad', count: 17, linemen: null }, null, ctx)).toBe(false);
    const college: SheetContext = { ruleSet: resolveRuleSet('college_2026'), league: collegeLeague };
    expect(itemKey({ id: 'd', kind: 'draft', yearsFromHighSchool: 3 }, null, college)).toBe(true);
    expect(itemKey({ id: 'd', kind: 'draft', yearsFromHighSchool: 2 }, null, college)).toBe(false);
    const w = stubWorld();
    expect(workSheet(w, 'evaluate_players', SEAT, 2027, rules, ctx)!.items.every((x) => x.kind === 'roster')).toBe(true);
    expect(workSheet(w, 'evaluate_players', SEAT, 2027, rules, college)!.items.every((x) => x.kind === 'draft')).toBe(true);
    // The college league file has no work rules: no program sheet there (the job's own screen opens instead).
    expect(workSheet(w, 'program_design', SEAT, 2027, rules, college)).toBeNull();
    const sheet = workSheet(w, 'program_design', SEAT, 2027, rules, ctx)!;
    const key = sheetKey(sheet, rules, ctx);
    expect(markSheet(sheet, rules, key, ctx).every((x) => x.correct)).toBe(true);
  });

  it('a strength coach hands in the program sheet through the interview host', () => {
    const o: interviews.Opening = { ...opening, positionId: 'pos:strength_coach', rung: 4, group: 'strength', side: 'any' };
    const w = stubWorld(o);
    const h = sitHost(w);
    const s = h.work('program_design')!;
    const key = sheetKey(s, rules, chairContext(w, 2));
    expect(h.handIn('program_design', key)).toEqual({ ok: true, grade: 1 });
  });
});
