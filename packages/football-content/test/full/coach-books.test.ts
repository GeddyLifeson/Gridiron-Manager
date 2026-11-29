import { describe, expect, it } from 'vitest';
import { computeStatus, type RandomStream } from '@gm/schema';
import { full } from '@gm/football-content';

const PLAY_IDS = new Set(full.FULL_PLAYS.map((p) => p.id));
const CALL_IDS = new Set(full.FULL_DEFENSE.map((d) => d.id));

/** A small deterministic stream for tests (mulberry32); the game passes an engine-core stream keyed by the person. */
function testStream(seed: number): RandomStream {
  let a = seed >>> 0; let draws = 0;
  const next = (): number => { draws++; a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0; };
  const uniform = (): number => next() / 2 ** 32;
  return {
    name: 'test', get draws() { return draws; }, nextU32: next, uniform,
    normal: () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform()),
    chance: (p: number) => uniform() < p,
  } as unknown as RandomStream;
}

const book = (personId: number, off: string, def: string, mentors?: full.CoachBook[]): full.CoachBook =>
  full.coachBook({ personId, offenseFamily: off, defenseFamily: def, base: full.COLLEGE_BOOK, stream: testStream(personId), ...(mentors ? { mentors } : {}) });

describe('family leans', () => {
  for (const [family, l] of Object.entries(full.FAMILY_LEAN)) {
    it(`${family}: every core and lean id is authored content and every size cites a fact row`, () => {
      const ids = family.startsWith('family.off.') ? PLAY_IDS : CALL_IDS;
      for (const id of [...l.core, ...l.leans.flatMap((g) => g.ids)]) expect(ids.has(id), id).toBe(true);
      for (const g of [...l.leans, ...Object.values(l.kinds), ...(l.bookSize ? [l.bookSize] : [])]) {
        expect(() => full.coachBookFact(g.fact), g.fact).not.toThrow();
        expect(g.x).toBeGreaterThan(0);
      }
    });
  }
});

describe('fact rows', () => {
  it('every row parses, and its stored status is the one computed from its sources', () => {
    expect(full.COACH_BOOK_FACTS.length).toBeGreaterThan(0);
    for (const r of full.COACH_BOOK_FACTS) expect(r.status, r.id).toBe(computeStatus(r));
  });
});

const distinctAny = (b: full.CoachBook): number =>
  new Set([...Object.values(b.offense), b.runMiddle].flatMap((m) => (m ?? []).filter((e) => (e.when ?? 'any') === 'any').map((e) => e.id))).size;

describe('sourced shape', () => {
  it('pass shares show in the call-kind weights: an Air Raid picks passes more, a flexbone far less', () => {
    const air = book(1, 'family.off.air-raid', 'family.def.odd-front');
    const opt = book(2, 'family.off.triple-option', 'family.def.odd-front');
    expect(air.kindWeights.dropback_pass!).toBeGreaterThan(1.3);
    expect(air.kindWeights.run!).toBeLessThan(0.7);
    expect(opt.kindWeights.dropback_pass!).toBeLessThan(0.4);
    expect(opt.kindWeights.run!).toBeGreaterThan(1.5);
  });

  it('book sizes follow the sourced counts: a pro-style book is no larger than 30 core plays, an Air Raid book smaller', () => {
    for (let id = 1; id <= 20; id++) {
      const pro = book(id, 'family.off.pro-style', 'family.def.two-high-split-field');
      const air = book(id, 'family.off.air-raid', 'family.def.two-high-split-field');
      expect(distinctAny(pro)).toBeLessThanOrEqual(30);
      expect(distinctAny(air)).toBeLessThan(distinctAny(pro));
    }
  });
});

describe('coach books', () => {
  it('the same person and seed make the same book', () => {
    expect(book(7, 'family.off.air-raid', 'family.def.pressure-man')).toEqual(book(7, 'family.off.air-raid', 'family.def.pressure-man'));
  });

  it('two coaches in the same family run different books', () => {
    const a = book(11, 'family.off.air-raid', 'family.def.odd-front');
    const b = book(12, 'family.off.air-raid', 'family.def.odd-front');
    expect(full.bookIds(a).join() === full.bookIds(b).join() && a.pets.join() === b.pets.join()).toBe(false);
  });

  it('every entry is authored content with a positive weight, and no menu is emptied', () => {
    for (let id = 1; id <= 40; id++) {
      const b = book(id, 'family.off.triple-option', 'family.def.three-safety');
      for (const [k, menu] of Object.entries(b.offense)) {
        expect(menu!.filter((e) => (e.when ?? 'any') === 'any').length, k).toBeGreaterThanOrEqual(Math.min(2, full.COLLEGE_BOOK.offense[k as keyof typeof b.offense]!.filter((e) => (e.when ?? 'any') === 'any').length));
        for (const e of menu!) { expect(PLAY_IDS.has(e.id)).toBe(true); expect(e.weight).toBeGreaterThan(0); }
      }
      for (const menu of Object.values(b.defense)) for (const e of menu!) { expect(CALL_IDS.has(e.id)).toBe(true); expect(e.weight).toBeGreaterThan(0); }
    }
  });

  it('situational calls are never cut (a staff always has its goal-line and short-yardage calls)', () => {
    for (let id = 1; id <= 40; id++) {
      const b = book(id, 'family.off.air-raid', 'family.def.two-high-split-field');
      expect(b.offense.run!.some((e) => e.when === 'goalLine')).toBe(true);
      expect(Object.values(b.defense).some((m) => m!.some((e) => e.when === 'goalLine'))).toBe(true);
    }
  });

  it('the family shows: air raid coaches call mesh far more than triple option coaches do', () => {
    const share = (b: full.CoachBook, id: string): number => {
      const m = b.offense.quick_pass!; const t = m.reduce((s, e) => s + e.weight, 0);
      return (m.find((e) => e.id === id)?.weight ?? 0) / t;
    };
    let air = 0; let opt = 0;
    for (let id = 1; id <= 60; id++) { air += share(book(id, 'family.off.air-raid', 'family.def.odd-front'), 'pass_mesh'); opt += share(book(id + 1000, 'family.off.triple-option', 'family.def.odd-front'), 'pass_mesh'); }
    expect(air).toBeGreaterThan(2 * opt);
  });

  it('a coaching tree carries on: a protege runs his mentor\'s pet plays more often than others in his family do', () => {
    const mentor = book(500, 'family.off.wide-zone-play-action', 'family.def.four-down-one-high');
    const pet = mentor.pets.find((id) => PLAY_IDS.has(id))!;
    const weightOf = (b: full.CoachBook): number => Object.values(b.offense).concat([b.runMiddle]).flatMap((m) => m ?? []).filter((e) => e.id === pet).reduce((s, e) => s + e.weight, 0);
    let withMentor = 0; let without = 0;
    for (let id = 1; id <= 60; id++) {
      withMentor += weightOf(book(id, 'family.off.wide-zone-play-action', 'family.def.four-down-one-high', [mentor]));
      without += weightOf(book(id, 'family.off.wide-zone-play-action', 'family.def.four-down-one-high'));
    }
    expect(withMentor).toBeGreaterThan(without);
  });

  it('bookHas answers from the book itself', () => {
    const b = book(3, 'family.off.air-raid', 'family.def.pressure-man');
    for (const id of full.bookIds(b)) expect(full.bookHas(b, id)).toBe(true);
    expect(full.bookHas(b, 'not_a_play')).toBe(false);
  });
});

describe('defensive book size (F-playbook-0026)', () => {
  it('leaves defensive books uncut because the starter menus already sit inside the published 25 to 70 calls', () => {
    const f = full.coachBookFact('F-playbook-0026');
    expect(computeStatus(f)).toBe('Verified');
    for (const level of ['pro', 'college_top', 'college_second']) {
      const calls = new Set(Object.values(full.starterBookFor(level).defense).flat().map((e) => e.id));
      expect(calls.size).toBeGreaterThanOrEqual(25);
      expect(calls.size).toBeLessThanOrEqual(70);
    }
  });
});
