import { describe, expect, it } from 'vitest';
import type { interviewRoom } from '@gm/app-services';
import { interviewSources } from '../../src/app-root/sources/career.ts';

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
    expect(interviewSources(host(0))).toEqual({});
    expect(interviewSources(host(1)).interviews?.hire?.view()).toBe(view);
  });
  it('passes his acts to the host and redraws only when one lands', () => {
    let redraws = 0;
    const h = host(1);
    interviewSources(h, () => { redraws++; }).interviews!.hire!.act({ kind: 'delegate' });
    expect(h.acts).toEqual([{ kind: 'delegate' }]);
    expect(redraws).toBe(1);
    const bad = host(1, false);
    interviewSources(bad, () => { redraws++; }).interviews!.hire!.act({ kind: 'delegate' });
    expect(redraws).toBe(1);
  });
});
