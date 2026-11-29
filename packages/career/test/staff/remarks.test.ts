// The weight of his word (plans/head-coach-nuance.md item 6): careful wording measurably reduces unintended
// staff hours and leaks, a directive is still carried out whatever the wording, and eager, low-trust staff
// are the ones who turn remarks into work and stories.
import { describe, expect, it } from 'vitest';
import { hearRemark, remarkActChance, remarkEagerness, remarkLeakChance, remarkSpreadChance, type HeadCoachRemark, type RemarkListener, type RemarkWording } from '../../src/staff/index.ts';
import { stream } from '../gameday/fixtures.ts';
import { NEEDS } from './fixtures.ts';

const rec = (trust: number, respect: number) => ({ trust, respect, familiarity: 50, roleBelief: 50 });
const ZERO = { autonomy: 0, credit: 0, advancement: 0, security: 0, heard: 0, family_time: 0, loyalty_returned: 0 };

function staffRoom(n: number): RemarkListener[] {
  return Array.from({ length: n }, (_, i) => ({ personId: 10 + i, record: rec(40 + (i % 5) * 10, 50 + (i % 3) * 10), needs: NEEDS, leakBasePercent: 3 + (i % 4), staff: true }));
}

/** A week of remarks in staff meetings, all with one wording, over many seeds. */
function week(wording: RemarkWording, seeds: number) {
  const remarks: HeadCoachRemark[] = [
    { kind: 'question', subject: 'player:backup_qb', wording, setting: 'staff_meeting', sensitive: true },
    { kind: 'idea', subject: 'scheme:empty_set', wording, setting: 'staff_meeting', sensitive: false },
    { kind: 'praise', subject: 'player:rookie_wr', wording, setting: 'staff_meeting', sensitive: true },
    { kind: 'doubt', subject: 'player:starting_lt', wording, setting: 'one_on_one', sensitive: true },
  ];
  let hours = 0; let leaks = 0; let rumours = 0;
  for (let s = 0; s < seeds; s++) {
    const rng = stream(9000 + s);
    for (const r of remarks) {
      const out = hearRemark(r, staffRoom(18), rng);
      hours += out.unaskedHours; leaks += out.leaks; rumours += out.rumour ? 1 : 0;
    }
  }
  return { hours: hours / seeds, leaks: leaks / seeds, rumours: rumours / seeds };
}

describe('the weight of his word', () => {
  it('careful wording measurably reduces unintended staff hours, rumours and leaks', () => {
    const offhand = week('offhand', 400);
    const careful = week('careful', 400);
    const closed = week('closed', 400);
    expect(careful.hours).toBeLessThan(offhand.hours * 0.5);
    expect(closed.hours).toBeLessThan(careful.hours);
    expect(careful.leaks).toBeLessThan(offhand.leaks * 0.75);
    expect(closed.leaks).toBeLessThan(careful.leaks);
    expect(careful.rumours).toBeLessThan(offhand.rumours);
    // Offhand remarks are not free: a typical week of them costs a staff real hours (Billick's "it's done").
    expect(offhand.hours).toBeGreaterThan(5);
  });

  it('a directive is carried out whatever the wording, and its hours are not unasked', () => {
    const r: HeadCoachRemark = { kind: 'directive', subject: 'task:cutups', wording: 'closed', setting: 'one_on_one', sensitive: false };
    const out = hearRemark(r, staffRoom(30), stream(7));
    expect(out.unaskedHours).toBe(0);
    expect(out.intendedHours).toBeGreaterThan(0);
    expect(out.outcomes.filter((o) => o.acted).length).toBeGreaterThan(25);
  });

  it('eager staff act more; low trust leaks more; players never do staff work', () => {
    const keen: RemarkListener = { personId: 1, record: rec(70, 80), needs: NEEDS, leakBasePercent: 3, staff: true };
    const cool: RemarkListener = { personId: 2, record: rec(70, 30), needs: ZERO, leakBasePercent: 3, staff: true };
    const sour: RemarkListener = { personId: 3, record: rec(10, 30), needs: ZERO, leakBasePercent: 3, staff: true };
    const player: RemarkListener = { ...keen, personId: 4, staff: false };
    const q: HeadCoachRemark = { kind: 'question', subject: 'player:backup_qb', wording: 'offhand', setting: 'staff_meeting', sensitive: true };
    expect(remarkEagerness(keen)).toBeGreaterThan(remarkEagerness(cool));
    expect(remarkActChance(q, keen)).toBeGreaterThan(remarkActChance(q, cool));
    expect(remarkLeakChance(q, sour)).toBeGreaterThan(remarkLeakChance(q, keen));
    expect(remarkActChance(q, player)).toBe(0);
  });

  it('a team meeting carries a sensitive remark further than a one-on-one', () => {
    const base = { kind: 'question', subject: 'player:backup_qb', wording: 'offhand', sensitive: true } as const;
    expect(remarkSpreadChance({ ...base, setting: 'team_meeting' })).toBeGreaterThan(remarkSpreadChance({ ...base, setting: 'one_on_one' }));
    expect(remarkSpreadChance({ ...base, setting: 'staff_meeting', sensitive: false })).toBeLessThan(remarkSpreadChance({ ...base, setting: 'staff_meeting' }));
  });

  it('takes exactly three draws per listener, so outcomes are reproducible', () => {
    let n = 0;
    const counter = () => { n++; return 0.5; };
    hearRemark({ kind: 'idea', subject: 'x', wording: 'offhand', setting: 'staff_meeting', sensitive: false }, staffRoom(7), counter);
    expect(n).toBe(21);
    const a = hearRemark({ kind: 'idea', subject: 'x', wording: 'offhand', setting: 'staff_meeting', sensitive: false }, staffRoom(7), stream(3));
    const b = hearRemark({ kind: 'idea', subject: 'x', wording: 'offhand', setting: 'staff_meeting', sensitive: false }, staffRoom(7), stream(3));
    expect(a).toEqual(b);
  });
});
