// The user's cutdown desk (M6.4, L5.2.1 W-29 finalSay.roster): his authority comes from the club's record of
// who holds the roster field; orders are spent at the cut and the report kept; the desk saves and restores.
import { describe, it, expect } from 'vitest';
import type { loop } from '@gm/world';
import { CutdownDesk } from '../../src/play/cutdown-desk.ts';
import { RELATIONSHIPS_KEY } from '../../src/relationships/index.ts';

const USER = 100, GM = 200;
const world = (rosterJob: number | null, respect?: number): loop.LiveWorld => ({
  userPersonId: USER,
  date: { seasonYear: 2027 },
  teams: [{ id: 7, finalSay: { roster: rosterJob, contracts: null, draft: null, staffHiring: null } }],
  jobs: new Map([[1, { id: 1, teamId: 7, holderPersonId: USER }], [2, { id: 2, teamId: 7, holderPersonId: GM }]]),
  systemState: new Map(respect === undefined ? [] : [[RELATIONSHIPS_KEY, { records: { [`${GM}:${USER}`]: { respect } } }]]),
} as unknown as loop.LiveWorld);

describe('cutdown desk', () => {
  it('holding the roster field he decides; handing it over makes it delegated', () => {
    const d = new CutdownDesk();
    expect(d.authorityOn(world(1), 7).authority).toBe('decide');
    d.setDelegated(true);
    expect(d.authorityOn(world(1), 7).authority).toBe('delegated');
  });

  it('when another job holds it he advises, weighed by that person\'s respect (neutral without a record)', () => {
    const d = new CutdownDesk();
    expect(d.authorityOn(world(2, 80), 7)).toEqual({ authority: 'advise', holderPersonId: GM, relationship: 0.8 });
    expect(d.authorityOn(world(2), 7).relationship).toBe(0.5);
    expect(d.authorityOn(world(null), 7)).toEqual({ authority: 'advise', holderPersonId: null, relationship: 0.5 });
  });

  it('requests replace by player, a new club starts fresh, and the hook binds only his club while he works there', () => {
    const d = new CutdownDesk();
    d.request(7, { personId: 9, ask: 'keep', strength: 'mention' });
    d.request(7, { personId: 9, ask: 'keep', strength: 'insist' });
    d.request(7, { personId: 4, ask: 'release', strength: 'recommend' });
    expect(d.filed!.requests).toHaveLength(2);
    expect(d.countBy('insist')).toBe(1);
    expect(d.binding(world(1), 8, true)).toBeUndefined();
    expect(d.binding(world(1), 7, false)).toBeUndefined();
    const u = d.binding(world(1), 7, true)!;
    expect(u.voice.authority).toBe('decide');
    u.onResolved!({ keep: [1, 2, 9], outcomes: [{ personId: 9, ask: 'keep', strength: 'insist', granted: true, reason: 'final_say', standing: 0 }] });
    expect(d.filed).toBeNull();
    expect(d.report).toMatchObject({ season: 2027, teamId: 7, keep: [1, 2, 9] });
    d.request(8, { personId: 3, ask: 'keep', strength: 'mention' });
    d.request(7, { personId: 5, ask: 'keep', strength: 'mention' });
    expect(d.filed).toEqual({ teamId: 7, requests: [{ personId: 5, ask: 'keep', strength: 'mention' }] });
    d.withdraw(5);
    expect(d.filed).toBeNull();
  });

  it('saves and restores orders, delegation and the last report', () => {
    const d = new CutdownDesk();
    d.request(7, { personId: 9, ask: 'keep', strength: 'insist' });
    d.setDelegated(true);
    const back = CutdownDesk.restore(JSON.parse(JSON.stringify(d.save())));
    expect(back.save()).toEqual(d.save());
    expect(() => CutdownDesk.restore({ ...d.save(), version: 2 as 1 })).toThrow();
  });
});
