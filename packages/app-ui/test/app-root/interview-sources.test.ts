import { describe, expect, it } from 'vitest';
import type { interviewRoom } from '@gm/app-services';
import { applyIntent, interviewSources } from '../../src/app-root/sources/career.ts';

const view = { opening: { title: 'Linebackers coach', team: 'Bayport', date: '2026', group: 'position' }, candidates: [], stage: 'reviewing', delegateTo: null } as unknown as interviewRoom.HireView;

function host(chairs: number, ok = true): interviewRoom.HiringHost & { acts: unknown[] } {
  const acts: unknown[] = [];
  return {
    acts,
    chairs: () => Array.from({ length: chairs }, (_, i) => ({ seatId: i, title: 't', status: 'open' as const, waiting: false })),
    view: () => view,
    act: (a) => { acts.push(a); return ok ? { ok: true, state: { marks: {}, passed: [], offered: null, delegated: false } } : { ok: false, key: 'hiring.closed' }; },
  };
}

describe('hiring screen source (people.hiring over his staged searches)', () => {
  it('mounts only while a search is open', () => {
    expect(interviewSources({ hire: host(0) }).interviews?.hire).toBeUndefined();
    expect(interviewSources({ hire: host(1) }).interviews?.hire?.view()).toBe(view);
  });
  it('coach.interview always has a source; with no interview to sit its view is empty, not the placeholder', () => {
    expect(interviewSources({}).interviews?.sit?.view()).toBeNull();
  });
  it('passes his acts to the host and redraws only when one lands', () => {
    let redraws = 0;
    const h = host(1);
    interviewSources({ hire: h }, () => { redraws++; }).interviews!.hire!.act({ kind: 'delegate' });
    expect(h.acts).toEqual([{ kind: 'delegate' }]);
    expect(redraws).toBe(1);
    const bad = host(1, false);
    interviewSources({ hire: bad }, () => { redraws++; }).interviews!.hire!.act({ kind: 'delegate' });
    expect(redraws).toBe(1);
  });
});

describe('his job applications (job market apply button, coach.interview)', () => {
  const sitView = { stage: 'offered' } as unknown as interviewRoom.SitView;
  function sit(): interviewRoom.SitHost & { log: unknown[] } {
    const log: unknown[] = [];
    return {
      log,
      apply: (seatId) => { log.push(['apply', seatId]); return { ok: true }; },
      view: () => sitView,
      act: () => ({ ok: true, state: { answers: {}, submitted: false } }),
      answerOffer: (accept) => { log.push(['offer', accept]); return { ok: true }; },
      recordTask: (taskId) => { log.push(['task', taskId]); return { ok: true, grade: 1 }; },
      work: () => null,
      handIn: (taskId) => { log.push(['hand_in', taskId]); return { ok: true, grade: 1 }; },
      nameStaff: (ids) => { log.push(['staff', ids]); return { ok: true }; },
    };
  }
  it('the apply button sends the chair to the world and ignores other intents', () => {
    const s = sit();
    let redraws = 0;
    const on = applyIntent(s, () => { redraws++; });
    on({} as never, { command: 'market.apply', target: 41 });
    on({} as never, { command: 'market.withdraw', target: 41 });
    expect(s.log).toEqual([['apply', 41]]);
    expect(redraws).toBe(1);
  });
  it('mounts the interview screen with the offer answer', () => {
    const s = sit();
    const src = interviewSources({ sit: s }).interviews!.sit!;
    expect(src.view()).toBe(sitView);
    src.answerOffer!(true);
    src.nameStaff!([7, 3]);
    expect(s.log).toEqual([['offer', true], ['staff', [7, 3]]]);
  });
  it('the finance answer goes to the career host as accept or decline', () => {
    const calls: unknown[] = [];
    let redraws = 0;
    const host = { answerFinanceOffer: (id: string, accept: boolean) => { calls.push([id, accept]); return { ok: true as const }; } } as unknown as Parameters<typeof applyIntent>[3];
    const on = applyIntent(null, () => { redraws++; }, undefined, host);
    on({} as never, { command: 'finance.answer_offer', target: 'settlement:12', value: 'accept' });
    on({} as never, { command: 'finance.answer_offer', target: 'settlement:12', value: 'maybe' });
    on({} as never, { command: 'market.apply', target: 3 });
    expect(calls).toEqual([['settlement:12', true]]);
    expect(redraws).toBe(1);
  });
});
