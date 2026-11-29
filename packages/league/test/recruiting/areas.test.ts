// Recruiting areas (career realism gap 3): plan, continuity, coverage, area recruiter and signee credit.
import { describe, expect, it } from 'vitest';
import {
  areaBoard, areaRecruiter, areaSizes, assignPieces, clearCredit, creditSignee, ensureAreas, generateClass, parsePiece, pieceCovers, planAreas, recruitingLedger, stateKm,
} from '../../src/recruiting/index.ts';
import { circleIds, context, factory, freshState, makePrograms } from './fixtures.ts';
import { areaStats, awayMatch } from './tools/area-fit.ts';

const prog = makePrograms(1, { regions: ['TX'] })[0]!;
const recruiters = prog.staffIds.filter((s) => s !== prog.headCoachId);

describe('recruiting areas', () => {
  it('gives every assistant an area, gives each piece one owner, and splits the home state among most of the staff', () => {
    const map = planAreas(prog, undefined);
    expect(Object.keys(map).map(Number).sort((a, b) => a - b)).toEqual(recruiters);
    for (const s of recruiters) expect(map[s]!.length).toBeGreaterThan(0);
    const all = Object.values(map).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(all.map((k) => parsePiece(k).region)).size).toBe(12);
    const texasOwners = recruiters.filter((s) => map[s]!.some((k) => parsePiece(k).region === 'TX'));
    expect(texasOwners.length).toBe(Math.round(0.77 * recruiters.length));
  });

  it('matches the published staff lists (F-recruiting-area-0008 to 0010)', () => {
    // Inputs are medians of the lists; split states and states per coach are emergent checks.
    // Split is 7 against the lists' 4.5: the plan sends the same number of coaches away from every home
    // state, where the lists send few from Florida and many from Michigan or Penn State (MA-90).
    expect(areaStats()).toEqual({ homeCover: 0.8, states: 12, split: 7, maxAway: 5, perCoach: 3 });
  });

  it('sends away coaches to nearby talent, as the published lists do (F-recruiting-area-0011, 0012)', () => {
    const fit = awayMatch();
    expect(fit.match).toBeGreaterThan(0.55);
    expect(fit.match).toBeGreaterThan(awayMatch({ ...areaSizes(), halfPullKm: 0 }).match + 0.15);
    const topAway = (home: string): string => {
      const count = new Map<string, number>();
      const p = { ...prog, region: home };
      for (const area of Object.values(planAreas(p, undefined))) for (const r of new Set(area.map((k) => parsePiece(k).region))) if (r !== home) count.set(r, (count.get(r) ?? 0) + 1);
      return [...count.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0];
    };
    expect(topAway('FL')).toBe('GA');
    expect(topAway('AR')).toBe('TX');
    expect(topAway('OH')).not.toBe('CA');
    expect(stateKm('FL', 'GA')).toBe(656);
    expect(stateKm('FL', 'GA')).toBe(stateKm('GA', 'FL'));
  });

  it('is the same plan for the same staff, and keeps a coach in his area when the staff changes', () => {
    expect(planAreas(prog, undefined)).toEqual(planAreas(prog, undefined));
    const before = planAreas(prog, undefined);
    const leaving = recruiters[0]!;
    const next = planAreas({ ...prog, staffIds: [...prog.staffIds.filter((s) => s !== leaving), 9999] }, before);
    for (const s of recruiters.slice(1)) for (const k of before[s]!) expect(next[s]).toContain(k);
    expect(next[9999]).toEqual(before[leaving]);
  });

  it('gives a new coach a piece of his home region first', () => {
    const map = planAreas(prog, undefined, (s) => (s === recruiters[3] ? 'OH' : undefined));
    expect(map[recruiters[3]!]!.some((k) => parsePiece(k).region === 'OH')).toBe(true);
  });

  it('finds exactly one area recruiter for every prospect, and builds his area board', () => {
    const programs = makePrograms(10);
    const { ctx } = context(programs);
    const state = freshState();
    const hs = generateClass(state, { classYear: 2027, programs: 10, topPrograms: 10, favourites: [], advisersAllowed: true }, factory(), circleIds(), ctx.rng);
    const p1 = programs[0]!;
    const map = ensureAreas(state, p1);
    let covered = 0;
    for (const p of hs) {
      const owners = Object.entries(map).filter(([, a]) => a.some((k) => pieceCovers(parsePiece(k), p))).map(([s]) => Number(s));
      expect(owners.length).toBeLessThanOrEqual(1);
      expect(areaRecruiter(state, p1.teamId, p)).toBe(owners[0] ?? null);
      covered += owners.length;
    }
    // The 12 covered states hold most of the talent (regions.json): most prospects have an area coach.
    expect(covered / hs.length).toBeGreaterThan(0.5);
    const s = Number(Object.keys(map)[0]);
    const board = areaBoard(state, p1.teamId, s, 2027);
    expect(board.every((p) => areaRecruiter(state, p1.teamId, p) === s)).toBe(true);
    // Same staff: no re-plan. The head coach moves a piece and the map follows.
    expect(ensureAreas(state, p1)).toBe(map);
    const piece = map[s]![0]!;
    const other = Number(Object.keys(map)[1]);
    const moved = assignPieces(state, p1.teamId, other, [piece]);
    expect(moved[other]).toContain(piece);
    expect(moved[s]).not.toContain(piece);
    expect(() => assignPieces(state, p1.teamId, other, ['ZZ'])).toThrow();
  });

  it('credits the signee to his recruiter and reads the class ledger', () => {
    const programs = makePrograms(10);
    const { ctx } = context(programs);
    const state = freshState();
    const hs = generateClass(state, { classYear: 2027, programs: 10, topPrograms: 10, favourites: [], advisersAllowed: true }, factory(), circleIds(), ctx.rng);
    const p1 = programs[0]!;
    ensureAreas(state, p1);
    const p = hs.find((q) => areaRecruiter(state, p1.teamId, q) !== null)!;
    const rec = areaRecruiter(state, p1.teamId, p)!;
    state.ties[`${p.personId}:${p1.teamId}`] = { prospectId: p.personId, teamId: p1.teamId, recruiterId: rec } as never;
    state.offers.push({ prospectId: p.personId, teamId: p1.teamId, day: 1, committable: true } as never);
    state.status[p.personId] = { ...state.status[p.personId]!, status: 'signed', teamId: p1.teamId };
    creditSignee(state, p, p1.teamId);
    const row = recruitingLedger(state, p1.teamId, 2027).find((r) => r.staffId === rec)!;
    expect(row).toMatchObject({ signees: 1, areaSignees: 1, areaOffered: 1, areaOfferedSigned: 1 });
    clearCredit(state, 2027);
    expect(Object.keys(state.credit!)).toHaveLength(0);
  });
});
