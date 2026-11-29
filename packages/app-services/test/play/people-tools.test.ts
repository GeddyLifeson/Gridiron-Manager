// Health, player designer and coaching school over a career world (full app test 2026-11-29 follow-up): each screen
// action changes the world. Health: a pressed case is written back and logged (D11.3.3); the report follows the
// user's rung (H5.6.2). Designer: a running career keeps it closed (D13.1.1). School: an opened lesson is recorded.
import { describe, expect, it } from 'vitest';
import { stream } from '@gm/engine-core';
import { medical } from '@gm/league';
import { generation, health, loop } from '@gm/world';
import { HEALTH_PRESSURE_KEY, SCHOOL_KEY, healthViewerOf, lessonOpens, openSeatLesson, pressSeatCase, seatDesignerHost, WORLD_EDITED_KEY, seatHealthView, seatSchoolView, decideSeatSurgery,
  answerSeatKneel, seatKneelProblem, seatTeachingRules, schoolStoreOf } from '../../src/play/index.ts';
import { kneelOut } from '../../src/teaching/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { healthBinding } from '../../src/newgame/binding.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { CURRICULUM } from '../../src/teaching/index.ts';
import { SANDBOX_WORLD_KEY, isSandboxWorld } from '../../src/newgame/sandbox.ts';

function world(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

/** A seat club with a roster, and one known knee case opened on its first player through the medical module. */
function withCase(typeId = 'knee') {
  const w = world();
  const [teamId, roster] = [...w.rosters].find(([, ids]) => ids.length > 0)!;
  const personId = roster[0]!;
  const b = healthBinding();
  const day = health.dayOf(w.date);
  const c = medical.openCase(
    { injuryId: 1, personId, teamId, typeId, grade: 2, day, mechanism: 'contact_lower', fromPlayingThrough: false, hideable: false },
    { catalogue: b.catalogue, staff: medical.medicalStaffOf({ trainer: null, physician: null, consultantIds: [] }), rules: b.rules('pro'), toughness: 0.5, priorConcussionDays: [], evaluationMissed: false },
    (scope) => stream(w.seed, 'test.case', scope),
  )!;
  w.systemState.set(health.HEALTH_KEY, { ...health.emptyHealth(), cases: [c], nextCaseId: 2, opened: 1 });
  return { w, teamId, personId, caseId: c.id };
}

describe('health screen over the world (H5)', () => {
  it('a surgery-optional row offers the choice to the head coach only; his answer is recorded and surgery moves the case', () => {
    const { w, teamId, caseId } = withCase('turf_toe');
    const row = seatHealthView(w, teamId, null).rows[0]!;
    expect(row.surgery).not.toBeNull();
    expect(row.surgery!.canAsk).toBe(true);
    expect(row.surgery!.operativeReturnInDays).toBe(medical.surgeryReturnDay(0, medical.surgeryOption('turf_toe')!.operativeMonths));
    expect(decideSeatSurgery(w, teamId, null, caseId, 'surgery')).toBeNull();
    const store = w.systemState.get(HEALTH_PRESSURE_KEY) as { surgery: [number, string][]; lastSurgery: { surgery: boolean; ask: string } };
    expect(store.lastSurgery.ask).toBe('surgery');
    expect(store.surgery).toEqual([[caseId, store.lastSurgery.surgery ? 'surgery' : 'play']]);
    const c = health.healthOf(w).cases.find((x) => x.id === caseId)!;
    const after = seatHealthView(w, teamId, null).rows[0]!.surgery!;
    if (store.lastSurgery.surgery) {
      expect(c.surgeryDay).toBe(health.dayOf(w.date));
      expect(c.truth.totalDays - c.truth.progressDays).toBe(row.surgery!.operativeReturnInDays);
      expect(after.canAsk).toBe(false);
      expect(decideSeatSurgery(w, teamId, null, caseId, 'surgery')).toBe('he has already had surgery');
    } else {
      expect(c.surgeryDay).toBeUndefined();
      expect(after.decided).toBe('play');
    }
  });

  it('asking him to play on is logged as pressure; a knee row has no surgery choice', () => {
    const { w, teamId, caseId } = withCase('turf_toe');
    expect(decideSeatSurgery(w, teamId, null, caseId, 'play')).toBeNull();
    const store = w.systemState.get(HEALTH_PRESSURE_KEY) as { log: { kind: string }[] };
    expect(store.log.map((r) => r.kind)).toEqual(['ask_delay_surgery']);
    const k = withCase('knee');
    expect(seatHealthView(k.w, k.teamId, null).rows[0]!.surgery).toBeNull();
    expect(decideSeatSurgery(k.w, k.teamId, null, k.caseId, 'surgery')).toBe('his injury has no surgery choice');
  });

  it('a user with no job on the club sees the whole team, with ranges', () => {
    const { w, teamId, personId } = withCase();
    const v = seatHealthView(w, teamId, null);
    expect(v.viewer).toBe('head_coach');
    expect(v.rows.map((r) => r.personId)).toEqual([personId]);
    expect(v.rows[0]!.kinds).toContain('ask_trainer');
  });

  it('asking the trainer writes the pressed case into the health state and logs the act', () => {
    const { w, teamId, caseId } = withCase();
    expect(pressSeatCase(w, teamId, null, caseId, 'ask_trainer')).toBeNull();
    const c = health.healthOf(w).cases.find((x) => x.id === caseId)!;
    expect(c.pressureUses).toBe(1);
    const log = w.systemState.get(HEALTH_PRESSURE_KEY) as { log: unknown[]; last: { kind: string } };
    expect(log.log).toHaveLength(1);
    expect(log.last.kind).toBe('ask_trainer');
    expect(seatHealthView(w, teamId, null).rows[0]!.pressed).toBe(1);
  });

  it('refuses a case off the report and an override without a snap cap', () => {
    const { w, teamId, caseId } = withCase();
    expect(pressSeatCase(w, teamId, null, 999, 'ask_player')).toMatch(/not on your medical report/);
    const row = seatHealthView(w, teamId, null).rows[0]!;
    if (!row.kinds.includes('override_snap_cap')) expect(pressSeatCase(w, teamId, null, caseId, 'override_snap_cap')).toMatch(/snap cap/);
  });

  it('a position coach sees only his group (H5.6.2 rule 1)', () => {
    const { w, teamId } = withCase();
    const coach = 900001;
    const job = [...w.jobs.values()].find((j) => j.teamId === teamId && j.rung === 5);
    if (!job) return; // a club without a rung 5 chair in this world has nothing to test
    w.jobs.set(job.id, { ...job, holderPersonId: coach });
    const v = healthViewerOf(w, teamId, coach);
    expect(v.role).toBe('position_coach');
    expect(v.playerIds.length).toBeLessThan((w.rosters.get(teamId) ?? []).length);
  });
});

describe('player designer in a running career (D13.1.1)', () => {
  it('opens closed with the rule, and a start intent files nobody', () => {
    const w = world();
    const before = w.people.size;
    const host = seatDesignerHost(w, null);
    host.open();
    host.dispatch({ kind: 'start_blank' });
    const view = host.view() as { result?: { ok: boolean; rule: string } | null } | null;
    expect(JSON.stringify(view)).toMatch(/D13\.1\.1/);
    expect(host.filed()).toEqual([]);
    expect(w.people.size).toBe(before);
  });

  it('a world started as a sandbox (new-game switch) opens the designer', () => {
    const w = world();
    w.systemState.set(SANDBOX_WORLD_KEY, 1);
    expect(isSandboxWorld(w)).toBe(true);
    const host = seatDesignerHost(w, null);
    host.open();
    host.dispatch({ kind: 'start_blank' });
    expect(JSON.stringify(host.view())).not.toMatch(/D13\.1\.1/);
    expect(host.view()).not.toBeNull();
  });

  it('before the world starts (new-game designer step) the designer is open and a filed player marks the world edited', () => {
    const w = world();
    const before = w.people.size;
    const host = seatDesignerHost(w, null, { beforeStart: true });
    host.open();
    host.dispatch({ kind: 'start_archetype', position: 'DT', archetypeId: 'dt_three_technique' });
    host.dispatch({ kind: 'set_sandbox', on: true });
    host.dispatch({ kind: 'commit' });
    const v = host.view() as { result?: { ok: boolean } | null } | null;
    if (v?.result?.ok !== true) throw new Error(JSON.stringify(v?.result));
    expect(host.filed()).toHaveLength(1);
    expect(w.people.size).toBe(before + 1);
    expect(w.systemState.get(WORLD_EDITED_KEY)).toBe(1);
  });
});

describe('coaching school in a career (N5)', () => {
  it('opening a lesson records the open and its terms; an unknown lesson records nothing', () => {
    const w = world();
    const lesson = CURRICULUM.lessons.find((l) => l.terms.length > 0)!;
    expect(openSeatLesson(w, 'no.such.lesson')).toBeNull();
    expect(w.systemState.has(SCHOOL_KEY)).toBe(false);
    expect(openSeatLesson(w, lesson.id)).toEqual({ firstTerm: lesson.terms[0] });
    openSeatLesson(w, lesson.id);
    expect(lessonOpens(w, lesson.id)).toBe(2);
    expect(seatSchoolView(w, 1, 'pro').map.total).toBeGreaterThan(0);
  });

  it('the kneel card is graded against the exact answer from the rule set and recorded', () => {
    const w = world();
    const rules = seatTeachingRules('pro_2026');
    const p1 = seatKneelProblem(w, 'pro', rules);
    expect(seatKneelProblem(w, 'pro', rules)).toEqual(p1);
    expect(p1.opponentTimeouts).toBeLessThanOrEqual(rules.timeoutsPerHalf);
    const truth = kneelOut(p1, rules);
    const right = answerSeatKneel(w, 'pro', rules, { canKneelOut: truth.canKneelOut, kneels: truth.canKneelOut ? truth.kneels : 0 });
    expect(right.correct).toBe(true);
    expect(right.problem).toEqual(p1);
    const p2 = seatKneelProblem(w, 'pro', rules);
    expect(p2.id).toBe('kneel.2');
    const t2 = kneelOut(p2, rules);
    const wrong = answerSeatKneel(w, 'pro', rules, { canKneelOut: !t2.canKneelOut, kneels: 1 });
    expect(wrong.correct).toBe(false);
    expect(schoolStoreOf(w).clock).toEqual([{ problemId: 'kneel.1', type: 'kneel_out', correct: true }, { problemId: 'kneel.2', type: 'kneel_out', correct: false }]);
    expect(schoolStoreOf(w).lastClock).toEqual(wrong);
    expect(seatSchoolView(w, 1, 'pro').drills.clock).toEqual([{ key: 'kneel_out', n: 2, correct: 1, share: 0.5 }]);
  });

  it('opening a lesson keeps the clock records', () => {
    const w = world();
    const rules = seatTeachingRules('college_2026');
    answerSeatKneel(w, 'college', rules, { canKneelOut: false, kneels: 0 });
    openSeatLesson(w, CURRICULUM.lessons[0]!.id);
    expect(schoolStoreOf(w).clock).toHaveLength(1);
  });
});
