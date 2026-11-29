// The head coach's inbox for suggested area moves (RB-05): an assistant's suggestion is filed on the desk and the
// AI head coach answers it on the next recruiting day by the sourced tie rule (F-recruiting-area-0003, 0007):
// a piece in the home region of the assistant who would take it is moved, anything else is declined.
import { describe, expect, it } from 'vitest';
import { recruiting } from '@gm/league';
import { RecruitingDesk } from '../../src/play/recruiting-desk.ts';
import { buildRecruitingAreasView } from '../../src/read-models/recruiting/index.ts';
import { D, HEAD_COACH, NAMES, USER_STAFF, USER_TEAM, world, type World } from '../read-models/recruiting/fixture.ts';

function setUp(home: Record<number, string>): { w: World; ctx: recruiting.RecruitingContext } {
  const w = world();
  recruiting.ensureAreas(w.state, w.programs[USER_TEAM - 1]!);
  const ctx: recruiting.RecruitingContext = { ...w.ctx, programs: Object.assign(Object.create(w.ctx.programs), { homeRegionOf: (s: number) => home[s] }) };
  return { w, ctx };
}

function day(desk: RecruitingDesk, w: World, ctx: recruiting.RecruitingContext, d: number): void {
  desk.binding(USER_TEAM).act({ state: w.state, ctx, hook: w.hook, classYear: 2027, day: d, programs: w.programs });
}

describe('head coach inbox for suggested area moves', () => {
  it('accepts a move into the taker\'s home region, declines one with no ties, and keeps the answers through a save', () => {
    const base = world();
    recruiting.ensureAreas(base.state, base.programs[USER_TEAM - 1]!);
    const map = base.state.areas![USER_TEAM]!;
    const holder = Number(Object.keys(map).find((s) => Number(s) !== USER_STAFF && map[Number(s)]!.length >= 1)!);
    const homePiece = map[holder]![0]!;
    const homeRegion = recruiting.parsePiece(homePiece).region;
    const away = recruiting.AREA_REGIONS.find((r) => r !== homeRegion)!;
    const { w, ctx } = setUp({ [USER_STAFF]: homeRegion });
    const desk = new RecruitingDesk();
    const yes = desk.fileAreaRequest({ teamId: USER_TEAM, askedBy: USER_STAFF, toStaffId: USER_STAFF, pieces: [homePiece], day: D('2026-05-07') });
    const no = desk.fileAreaRequest({ teamId: USER_TEAM, askedBy: USER_STAFF, toStaffId: USER_STAFF, pieces: [away], day: D('2026-05-07') });
    const gone = desk.fileAreaRequest({ teamId: USER_TEAM, askedBy: USER_STAFF, toStaffId: 999, pieces: [homePiece], day: D('2026-05-07') });
    expect(desk.areaRequests.map((r) => r.answer)).toEqual(['pending', 'pending', 'pending']);
    expect(w.state.areas![USER_TEAM]![USER_STAFF]).not.toContain(homePiece);

    day(desk, w, ctx, D('2026-05-13'));
    const byId = new Map(desk.areaRequests.map((r) => [r.id, r]));
    expect(byId.get(yes.id)).toMatchObject({ answer: 'accepted', reason: 'has_ties', ties: ['home'], answeredDay: D('2026-05-13'), answeredBy: HEAD_COACH });
    expect(byId.get(no.id)).toMatchObject({ answer: 'declined', reason: 'no_ties' });
    expect(byId.get(gone.id)).toMatchObject({ answer: 'declined', reason: 'not_on_staff' });
    expect(w.state.areas![USER_TEAM]![USER_STAFF]).toContain(homePiece);
    expect(w.state.areas![USER_TEAM]![holder]).not.toContain(homePiece);
    expect(w.state.areas![USER_TEAM]![USER_STAFF]).not.toContain(away);

    // A second recruiting day the same week (two classes open) answers nothing again.
    day(desk, w, ctx, D('2026-05-13'));
    expect(desk.areaRequests.filter((r) => r.answeredDay === D('2026-05-13'))).toHaveLength(3);

    const back = RecruitingDesk.restore(JSON.parse(JSON.stringify(desk.save())));
    expect(back.areaRequests).toEqual(desk.areaRequests);
    // A save from before the inbox has no requests.
    expect(RecruitingDesk.restore({ version: 1, queue: [], log: [] }).areaRequests).toEqual([]);

    const v = buildRecruitingAreasView({ state: w.state, ctx, teamId: USER_TEAM, staffId: USER_STAFF, classYear: 2027, rights: { plan: 'suggest' }, names: NAMES, requests: desk.areaRequests });
    expect(v.requests.map((r) => r.id)).toEqual([gone.id, no.id, yes.id]);
    expect(v.requests[2]).toMatchObject({ askedBy: `Person ${USER_STAFF}`, toStaff: `Person ${USER_STAFF}`, answer: 'accepted', answeredBy: `Person ${HEAD_COACH}` });
  });

  it('counts where the coach played and coached as ties too (fact 0007), and names the ties used', () => {
    const base = world();
    recruiting.ensureAreas(base.state, base.programs[USER_TEAM - 1]!);
    const map = base.state.areas![USER_TEAM]!;
    const others = Object.keys(map).map(Number).filter((s) => s !== USER_STAFF).flatMap((s) => map[s]!);
    const [a, b] = [...new Set(others.map((k) => recruiting.parsePiece(k).region))];
    const pa = others.find((k) => recruiting.parsePiece(k).region === a)!;
    const pb = others.find((k) => recruiting.parsePiece(k).region === b)!;
    const ties = [{ region: 'ZZ', kind: 'home' as const }, { region: a!, kind: 'played' as const }, { region: b!, kind: 'coached' as const }];
    const w = world();
    recruiting.ensureAreas(w.state, w.programs[USER_TEAM - 1]!);
    const ctx: recruiting.RecruitingContext = { ...w.ctx, programs: Object.assign(Object.create(w.ctx.programs), { homeRegionOf: () => 'ZZ', tieRegionsOf: (s: number) => (s === USER_STAFF ? ties : []) }) };
    const desk = new RecruitingDesk();
    desk.fileAreaRequest({ teamId: USER_TEAM, askedBy: USER_STAFF, toStaffId: USER_STAFF, pieces: [pa, pb], day: D('2026-05-07') });
    desk.fileAreaRequest({ teamId: USER_TEAM, askedBy: USER_STAFF, toStaffId: USER_STAFF, pieces: [pa], day: D('2026-05-07') });
    const far = recruiting.AREA_REGIONS.find((r) => r !== a && r !== b)!;
    desk.fileAreaRequest({ teamId: USER_TEAM, askedBy: USER_STAFF, toStaffId: USER_STAFF, pieces: [pa, far], day: D('2026-05-07') });
    day(desk, w, ctx, D('2026-05-13'));
    expect(desk.areaRequests.map((r) => [r.answer, r.reason, r.ties ?? null])).toEqual([
      ['accepted', 'has_ties', ['played', 'coached']],
      ['accepted', 'has_ties', ['played']],
      ['declined', 'no_ties', null],
    ]);
    expect(w.state.areas![USER_TEAM]![USER_STAFF]).toEqual(expect.arrayContaining([pa, pb]));
    expect(w.state.areas![USER_TEAM]![USER_STAFF]).not.toContain(far);
  });

  it('declines when the world knows no home region for the coach', () => {
    const { w, ctx } = setUp({});
    const map = w.state.areas![USER_TEAM]!;
    const holder = Number(Object.keys(map).find((s) => Number(s) !== USER_STAFF && map[Number(s)]!.length >= 1)!);
    const piece = map[holder]![0]!;
    const desk = new RecruitingDesk();
    desk.fileAreaRequest({ teamId: USER_TEAM, askedBy: USER_STAFF, toStaffId: USER_STAFF, pieces: [piece], day: D('2026-05-07') });
    day(desk, w, ctx, D('2026-05-13'));
    expect(desk.areaRequests[0]).toMatchObject({ answer: 'declined', reason: 'no_ties' });
    expect(w.state.areas![USER_TEAM]![holder]).toContain(piece);
  });
});
