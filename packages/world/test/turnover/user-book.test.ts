import { describe, expect, it } from 'vitest';
import { full } from '@gm/football-content';
import type { PersonRecord } from '@gm/schema';
import { NAMES, loop, setup, trimmed } from '../fixtures.ts';
import * as generation from '../../src/generation/index.ts';
import * as turnover from '../../src/turnover/index.ts';

// The boss's book gate (F14.1.1, F-first-hire-0004): below the head coach he calls only what he has learned of his
// head coach's own book; install meetings, practice reps and film teach it.

const HEAD = 'pos:head_coach';

function scene() {
  const w = loop.createWorld({ setup: setup({}), content: trimmed(), names: NAMES, eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES] });
  const model = [...w.people.values()][0]!;
  const id = Math.max(...w.people.keys()) + 1;
  const { playing: _p, coaching: _c, scouting: _s, ...rest } = model;
  generation.placeUser(w, {
    ...rest, id, origin: 'user', provenance: null, externalRef: null, roles: ['coach'],
    name: { first: 'Book', last: 'Learner', suffix: null, nickname: null },
    traitBlock: { facets: {}, values: {}, goals: [], schemaVersion: 1, source: 'user' },
  } as PersonRecord, []);
  // Seat him in the first first-job chair (a position coach under a play caller).
  const chair = turnover.firstJobChairs(w)[0]!;
  w.jobs.set(chair.id, { ...chair, holderPersonId: id });
  return { w, user: id, chair };
}

describe("the boss's book gate", () => {
  it('a position coach learns his head coach\'s book; nothing is callable until learned', () => {
    const { w, chair } = scene();
    const wb = turnover.workingBook(w, w.userPersonId!)!;
    expect(wb).not.toBeNull();
    expect(wb.teamId).toBe(chair.teamId);
    const head = [...w.jobs.values()].find((j) => j.teamId === chair.teamId && j.positionId === HEAD)!.holderPersonId;
    expect(wb.headId).toBe(head);
    const ids = full.bookIds(wb.book);
    expect(ids.length).toBeGreaterThan(0);
    expect(turnover.learnedCalls(w)).toEqual([]);
    const first = ids[0]!;
    expect(turnover.userCallGate(w, first)).toEqual({ ok: false, reason: 'not_learned', knowledge: 0 });
    expect(turnover.userCallGate(w, 'play:not_in_any_book')).toMatchObject({ ok: false, reason: 'not_in_book' });
  });

  it('install meetings and practice reps make a play callable; film teaches every play a little', () => {
    const { w } = scene();
    const ids = full.bookIds(turnover.workingBook(w, w.userPersonId!)!.book);
    const [a, b] = ids;
    turnover.learnUserBook(w, 'install', [a!]);
    expect(turnover.userCallGate(w, a!).ok).toBe(false);
    turnover.learnUserBook(w, 'install', [a!]);
    turnover.learnUserBook(w, 'practice', [a!]);
    expect(turnover.userCallGate(w, a!)).toEqual({ ok: true });
    expect(turnover.learnedCalls(w)).toEqual([a]);
    turnover.learnUserBook(w, 'film');
    const s = turnover.userBook(w);
    expect(s.items[b!]).toBeCloseTo(turnover.USER_BOOK_FILM_GAIN, 10);
    expect(turnover.userCallGate(w, b!).ok).toBe(false);
    // Ids outside the book teach nothing.
    turnover.learnUserBook(w, 'install', ['play:not_in_any_book']);
    expect(turnover.userBook(w).items['play:not_in_any_book']).toBeUndefined();
  });

  it('a new head coach brings a new book: shared plays stay learned, the rest are gone', () => {
    const { w, chair } = scene();
    const ids = full.bookIds(turnover.workingBook(w, w.userPersonId!)!.book);
    for (let i = 0; i < 4; i++) turnover.learnUserBook(w, 'install', ids);
    expect(turnover.learnedCalls(w)).toEqual(ids);
    // Another coach takes the head chair.
    const headJob = [...w.jobs.values()].find((j) => j.teamId === chair.teamId && j.positionId === HEAD)!;
    const other = [...w.jobs.values()].find((j) => j.positionId === HEAD && j.teamId !== chair.teamId && j.holderPersonId !== null)!.holderPersonId!;
    w.jobs.set(headJob.id, { ...headJob, holderPersonId: other });
    const nb = full.bookIds(turnover.workingBook(w, w.userPersonId!)!.book);
    const learned = turnover.learnedCalls(w)!;
    expect(turnover.userBook(w).headId).toBe(other);
    for (const id of learned) { expect(nb).toContain(id); expect(ids).toContain(id); }
    for (const id of nb.filter((x) => !ids.includes(x))) expect(turnover.userCallGate(w, id).ok).toBe(false);
  });

  it('no gate for a head coach or a coach with no chair', () => {
    const { w, chair } = scene();
    w.jobs.set(chair.id, { ...chair, holderPersonId: null });
    expect(turnover.workingBook(w, w.userPersonId!)).toBeNull();
    expect(turnover.userCallGate(w, 'anything')).toEqual({ ok: true });
    expect(turnover.learnedCalls(w)).toBeNull();
  });
});
