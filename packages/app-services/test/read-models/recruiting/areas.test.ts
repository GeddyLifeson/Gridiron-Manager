// Recruiting area screen (gap 3, T4.6.1): the staff map with counts, uncovered states, the user's area board
// with both of his recruiters (F-recruiting-area-0002), and moving a piece by the plan right (S3).
import { describe, expect, it } from 'vitest';
import { recruiting } from '@gm/league';
import { buildRecruitingAreasView, type RecruitingAreasInput } from '../../../src/read-models/recruiting/index.ts';
import { assignArea } from '../../../src/commands/recruiting/index.ts';
import { NAMES, USER_STAFF, USER_TEAM, world, type World } from './fixture.ts';

const ALL = { evaluate: 'do_it', contact: 'do_it', visit: 'do_it', offer: 'do_it', plan: 'do_it' } as const;

function setUp(): World {
  const w = world();
  recruiting.ensureAreas(w.state, w.programs[USER_TEAM - 1]!);
  return w;
}
function input(w: World, over: Partial<RecruitingAreasInput> = {}): RecruitingAreasInput {
  return { state: w.state, ctx: w.ctx, teamId: USER_TEAM, staffId: USER_STAFF, classYear: 2027, rights: ALL, names: NAMES, ...over };
}

describe('recruiting area screen', () => {
  it('lists every assistant with his pieces, counts each prospect once, and names the uncovered states', () => {
    const w = setUp();
    const v = buildRecruitingAreasView(input(w));
    const map = w.state.areas![USER_TEAM]!;
    expect(v.staff.map((s) => s.staffId)).toEqual(Object.keys(map).map(Number).sort((a, b) => a - b));
    expect(v.staff.find((s) => s.staffId === USER_STAFF)!.isUser).toBe(true);
    const klass = Object.values(w.state.prospects).filter((p) => p.classYear === 2027).length;
    const covered = v.staff.reduce((n, s) => n + s.prospects, 0);
    expect(covered + v.uncovered.reduce((n, u) => n + u.prospects, 0)).toBe(klass);
    for (const s of v.staff) expect(s.pieces.reduce((n, p) => n + p.prospects, 0)).toBe(s.prospects);
    for (const u of v.uncovered) expect(v.staff.some((s) => s.pieces.some((p) => p.region === u.region))).toBe(false);
    const mine = v.staff.find((s) => s.isUser)!;
    expect(v.myBoardTotal).toBe(mine.prospects);
    expect(v.assign).toBe('do_it');
  });

  it('shows the position coach beside the main recruiter when the staff chart names one', () => {
    const w = setUp();
    const p = recruiting.areaBoard(w.state, USER_TEAM, USER_STAFF, 2027)[0]!;
    recruiting.tieOf(w.state, p.personId, USER_TEAM).recruiterId = USER_STAFF;
    const coach = USER_TEAM * 100 + 5;
    const ctx: recruiting.RecruitingContext = { ...w.ctx, programs: Object.assign(Object.create(w.ctx.programs), { positionCoachOf: () => coach }) };
    const row = buildRecruitingAreasView(input(w, { ctx })).myBoard.find((r) => r.personId === p.personId)!;
    expect(row.recruiter).toBe(`Person ${USER_STAFF}`);
    expect(row.positionCoach).toBe(`Person ${coach}`);
    expect(buildRecruitingAreasView(input(w)).myBoard.find((r) => r.personId === p.personId)!.positionCoach).toBeNull();
  });

  it('moves a piece for the owner of the plan, sends a request for a suggester, refuses anyone else and bad pieces', () => {
    const w = setUp();
    const v = buildRecruitingAreasView(input(w));
    const from = v.staff.find((s) => !s.isUser && s.pieces.length > 0)!;
    const piece = from.pieces[0]!.key;
    const c = { state: w.state, teamId: USER_TEAM, staffId: USER_STAFF, day: 0, rights: ALL };
    const asked = assignArea({ ...c, rights: { plan: 'suggest' } }, USER_STAFF, [piece]);
    expect(asked).toMatchObject({ ok: true, kind: 'request', request: { verb: 'plan', toStaffId: USER_STAFF, pieces: [piece] } });
    expect(w.state.areas![USER_TEAM]![from.staffId]).toContain(piece);
    expect(assignArea({ ...c, rights: {} }, USER_STAFF, [piece])).toMatchObject({ ok: false, rule: 'S3' });
    expect(assignArea(c, USER_STAFF, ['ZZ'])).toMatchObject({ ok: false, rule: 'T4.6.1' });
    expect(assignArea(c, 999, [piece])).toMatchObject({ ok: false, rule: 'T4.6.1' });
    const done = assignArea(c, USER_STAFF, [piece]);
    expect(done.ok && done.kind === 'done').toBe(true);
    expect(w.state.areas![USER_TEAM]![USER_STAFF]).toContain(piece);
    expect(w.state.areas![USER_TEAM]![from.staffId]).not.toContain(piece);
    expect(buildRecruitingAreasView(input(w)).staff.find((s) => s.isUser)!.pieces.map((p) => p.key)).toContain(piece);
  });
});
