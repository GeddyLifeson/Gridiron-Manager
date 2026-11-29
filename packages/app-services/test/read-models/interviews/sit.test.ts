import { describe, expect, it } from 'vitest';
import { interviews } from '@gm/career';
import { turnover, type loop } from '@gm/world';
import { sitHost, SIT_KEY } from '../../../src/read-models/interviews/sit.ts';

// A stub save with one application the world shortlisted (the world's own flow is tested in world/test/turnover/user-jobs).
const SEAT = 40;
const opening: interviews.Opening = { seatId: SEAT, positionId: 'pos:position_coach', rung: 3, group: 'position', side: 'offense', level: 'pro' };
function stubWorld(stage: turnover.ApplicationStage, held = true): loop.LiveWorld {
  const slate = interviews.slate(opening, []).map((q) => q.id);
  const app: turnover.UserApplication = { seatId: SEAT, teamId: 2, season: 2027, stage, opening, panel: [8], slate, answers: {}, practical: {}, dueTick: 9 };
  const state: turnover.UserJobsState = { tick: 1, held: held ? [{ seatId: SEAT, teamId: 2, untilTick: 4 }, { seatId: 41, teamId: 3, untilTick: 4 }] : [], applications: [app] };
  return {
    userPersonId: 1, date: { seasonYear: 2027, dayIndex: 10 },
    people: new Map<number, unknown>([[8, { name: { first: 'Pat', last: 'Lead' } }]]), teams: [{ id: 2, identity: { name: 'Eastport' } }],
    jobs: new Map([[SEAT, { id: SEAT, teamId: 2, rung: 3, catalogueId: 'none', positionId: 'pos:position_coach', holderPersonId: null }], [41, { id: 41, teamId: 3, rung: 3, catalogueId: 'none', positionId: 'pos:position_coach', holderPersonId: null }]]),
    systemState: new Map<string, unknown>([[turnover.USER_JOBS_KEY, state]]),
  } as unknown as loop.LiveWorld;
}

describe('his job interview (coach.interview over the world application)', () => {
  it('shows the panel and the slate, keeps answers in the save, and hands them to the world on submit', () => {
    const w = stubWorld('interview');
    const h = sitHost(w, { grades: () => ({ [interviews.PRACTICAL_TASKS.position[0]!.id]: 0.8 }) });
    const v = h.view()!;
    expect(v.panel).toEqual([{ name: 'Pat Lead', lead: true }]);
    expect(v.opening.team).toBe('Eastport');
    expect(v.stage).toBe('open');
    for (const q of v.questions.slice(1)) expect(h.act({ kind: 'answer', questionId: q.id, option: q.options[0]!.key }).ok).toBe(true);
    expect(h.act({ kind: 'submit' })).toEqual({ ok: false, key: 'interview.unanswered' });
    expect(h.act({ kind: 'decline', questionId: v.questions[0]!.id }).ok).toBe(true);
    expect(w.systemState.get(SIT_KEY)).toBeTruthy();
    expect(h.act({ kind: 'submit' }).ok).toBe(true);
    const app = turnover.userJobsOf(w).applications[0]!;
    expect(app.stage).toBe('submitted');
    expect(Object.keys(app.answers).length).toBe(v.questions.length - 1);
    expect(Object.values(app.practical)).toEqual([0.8]);
    expect(h.view()!.stage).toBe('submitted');
  });

  it('applies through the world, and answers an offer', () => {
    const w = stubWorld('offered');
    const h = sitHost(w);
    expect(h.view()!.stage).toBe('offered');
    expect(h.apply(41)).toEqual({ ok: true });
    expect(h.apply(41).ok).toBe(false);
    expect(h.answerOffer(true)).toEqual({ ok: true });
    expect(turnover.userJobsOf(w).applications.find((a) => a.seatId === SEAT)!.stage).toBe('accepted');
  });
});
