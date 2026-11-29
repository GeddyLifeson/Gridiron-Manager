import { describe, expect, it } from 'vitest';
import { full } from '@gm/football-content';
import { NAMES, loop, setup, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

// Every world coach calls from his own book (F14.1.1, K2.1.2; Marlon 2026-11-29 12:27 UTC).

const content = trimmed();
const HEAD = 'pos:head_coach';
const world = () => loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES] });

function staffedTeam(w: ReturnType<typeof world>) {
  for (const t of w.teams) {
    const c = turnover.callersOf(w, t.id);
    const jobs = [...w.jobs.values()].filter((j) => j.teamId === t.id);
    const oc = jobs.find((j) => j.callsPlays && j.side === 'offense' && j.holderPersonId !== null);
    if (c.head !== null && oc && c.offense !== c.head) return { teamId: t.id, c };
  }
  throw new Error('no team with a head coach and an offensive coordinator who calls');
}

describe('coach books in the world', () => {
  it('the same world gives the same books (keyed by person, not draw order)', () => {
    const a = world(), b = world();
    const t = staffedTeam(a).teamId;
    expect(JSON.stringify(turnover.teamBook(a, t))).toBe(JSON.stringify(turnover.teamBook(b, t)));
  });

  it('families come from the level population and every book id is authored content', () => {
    const w = world();
    const { c } = staffedTeam(w);
    const f = turnover.familiesOf(w, c.head!, c.level);
    expect(f.offense.startsWith('family.off.')).toBe(true);
    expect(f.defense.startsWith('family.def.')).toBe(true);
    const base = new Set(full.bookIds(full.starterBookFor(c.level)));
    for (const id of full.bookIds(turnover.teamBook(w, c.teamId)!)) expect(base.has(id), id).toBe(true);
  });

  it('a coordinator works in the head coach\'s system: the boss\'s families, the boss first in his tree', () => {
    const w = world();
    const { c } = staffedTeam(w);
    const boss = turnover.familiesOf(w, c.head!, c.level);
    const sys = turnover.systemBook(w, c.offense!, c.head!, c.level);
    expect(sys.offenseFamily).toBe(boss.offense);
    expect(sys.ownerPersonId).toBe(c.offense);
    const off = turnover.sideBookOf(w, c, 'offense')!;
    expect(off.id).toBe(`coach.${c.offense}`);
  });

  it('the book follows the person: a new head coach changes the team\'s calls', () => {
    const w = world();
    const { teamId, c } = staffedTeam(w);
    const before = JSON.stringify(turnover.teamBook(w, teamId)!.defense);
    // Another head coach (from another team) takes the chair: same team, different book.
    const other = [...w.jobs.values()].find((j) => j.positionId === HEAD && j.teamId !== teamId && j.holderPersonId !== null && turnover.callersOf(w, j.teamId).level === c.level)!;
    const head = [...w.jobs.values()].find((j) => j.positionId === HEAD && j.teamId === teamId)!;
    w.jobs.set(head.id, { ...head, holderPersonId: other.holderPersonId });
    const after = turnover.teamBook(w, teamId)!;
    expect(JSON.stringify(after.defense)).not.toBe(before);
  });

  it('two head coaches at one level mostly differ in their books', () => {
    const w = world();
    const heads = [...w.jobs.values()].filter((j) => j.positionId === HEAD && j.holderPersonId !== null).slice(0, 12);
    const keys = new Set(heads.map((j) => JSON.stringify(turnover.personBook(w, j.holderPersonId!, turnover.callersOf(w, j.teamId).level).offense)));
    expect(keys.size).toBeGreaterThan(heads.length / 2);
  });

  it('a coordinator must learn his head coach\'s own book', () => {
    const w = world();
    const { c } = staffedTeam(w);
    const learn = turnover.bookToLearn(w, c.offense!);
    expect(learn.length).toBeGreaterThan(0);
    expect(learn[0]!.book.ownerPersonId).toBe(c.head);
    expect(turnover.bookToLearn(w, c.head!)).toEqual([]);
  });

  it('mentors are the head coaches he served under, most recent first', () => {
    const w = world();
    w.staffSeasons.push({ seasonYear: 1, teamId: 1, headCoachId: 900, staffIds: [5, 6] });
    w.staffSeasons.push({ seasonYear: 2, teamId: 2, headCoachId: 901, staffIds: [5] });
    w.staffSeasons.push({ seasonYear: 3, teamId: 3, headCoachId: 5, staffIds: [7] });
    expect(turnover.mentorsOf(w, 5)).toEqual([901, 900]);
    expect(turnover.mentorsOf(w, 7)).toEqual([5]);
  });
});
