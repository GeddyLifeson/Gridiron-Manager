// The staff work week in the career (S3.1.1; gap audit 2026-11-29 item 1). A user placed in a seat below
// coordinator gets his week's duties as tasks with due slots; a tagging form holds the answers back; a perfect
// breakdown handed in grades 100 on the truth part and tasks he leaves are graded as not done; every staff of the
// competition is graded by AI workers, and the record is the same for the same seed.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { ladder } from '@gm/career';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, filmWeek, handIn, staffWorkState, userForm, userTasks, workRecordOf } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { staffOf } from '../../src/play/team-delegation.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

/** A pro career with the user sitting in the seat team's held seat whose duties include film tagging. */
function careerWithTagger(): { y: CareerYear; world: loop.LiveWorld; seatId: number } {
  const world = freshWorld();
  const team = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
  const staff = staffOf(world, team, 'pro')!;
  const seat = staff.seats.find((s) => s.holderPersonId !== null && s.rung !== null && s.rung <= 6
    && ladder.weekScreen(ladder.seatDutyList(staff, s.seatId), 'game').some((a) => a.duty.kind === 'tagging' && a.ownership !== 'observe'));
  if (!seat) throw new Error('test: no held tagging seat on the seat staff');
  world.userPersonId = seat.holderPersonId;
  const y = CareerYear.start({ world, content: CONTENT, seatTeamId: team, games: doubleGames, resolver: 'reference' });
  return { y, world, seatId: seat.seatId };
}

describe('staff work week', () => {
  it('gives the user his duties, grades his hand-ins against the film, and grades every staff', () => {
    const { y, world, seatId } = careerWithTagger();
    // Week 1 opens with no film yet; weeks run until the opponent has film to break down.
    for (let i = 0; i < 3; i++) y.delegateWeek();
    const ctx = y.staffWorkContext();
    const mine = userTasks(ctx);
    expect(mine).not.toBeNull();
    expect(mine!.seatId).toBe(seatId);
    const tag = mine!.tasks.find((t) => t.kind === 'tagging')!;
    expect(tag.due).not.toBeNull();
    expect(tag.hours).toBeGreaterThan(0);

    // The form holds every call field back.
    const form = userForm(ctx, tag.dutyId)!;
    expect(form.kind).toBe('rows');
    if (form.kind !== 'rows') throw new Error('rows form');
    expect(form.rows.length).toBeGreaterThan(20);
    for (const r of form.rows) for (const f of ['coveragePost', 'concept', 'front', 'personnel']) if (f in r) expect(r[f]).toBeNull();

    // A perfect breakdown of the same film (built here from the archive as the truth is).
    const open = staffWorkState(world).open!;
    const t = open.teams.find((x) => x.worldTeamId === mine!.teamId)!;
    expect(t.opponentSeasonId).not.toBeNull();
    const fw = filmWeek(ctx.season.film, open.season, open.filmBeforeWeek, t.seasonTeamId, t.opponentSeasonId);
    const seat = staffOf(world, mine!.teamId, 'pro')!.seats.find((s) => s.seatId === seatId)!;
    const study = ladder.facingSide(seat.side === 'offense' ? 'offense' : 'defense');
    const answers = ladder.taggable(fw.opponentRecent).filter((p) => p.side === study).map(ladder.tagRow);
    expect(answers.length).toBe(form.rows.length);
    expect(handIn(ctx, tag.dutyId, { kind: 'plan', choices: [] })).toBe('wrong_shape');
    expect(handIn(ctx, 'duty:not-mine', { kind: 'rows', answers, missed: 0 })).toBe('not_yours');
    expect(handIn(ctx, tag.dutyId, { kind: 'rows', answers, missed: 0 })).toBe('ok');

    y.delegateWeek();
    const graded = y.lastStaffWeek!;
    expect(graded).not.toBeNull();
    expect(graded.seatId).toBe(seatId);
    const p = graded.products.find((x) => x.dutyId === tag.dutyId)!;
    expect(p.late).toBe(false);
    expect(p.truthScore).toBe(100);
    // Tasks he left are graded as not done.
    const left = graded.products.filter((x) => x.dutyId !== tag.dutyId && x.late);
    expect(left.length).toBeGreaterThan(0);
    // (A blank self-scout keeps the points of tendencies it was not required to flag, so "not done" is low, not always 0.)
    for (const x of left) if (x.truthScore !== null) expect(x.truthScore).toBeLessThan(100);
    expect(left.some((x) => x.truthScore !== null && x.truthScore < 50)).toBe(true);
    expect(graded.hours).toBeGreaterThan(0);

    // AI staffs elsewhere in the competition have a record too.
    const others = [...world.jobs.values()].filter((j) => j.teamId !== mine!.teamId && j.holderPersonId !== null);
    const withRecord = others.filter((j) => Object.keys(workRecordOf(world, j.holderPersonId!)).length > 0);
    expect(withRecord.length).toBeGreaterThan(10);
  });

  it('is the same for the same seed', () => {
    const a = careerWithTagger(), b = careerWithTagger();
    for (let i = 0; i < 3; i++) { a.y.delegateWeek(); b.y.delegateWeek(); }
    expect(JSON.stringify(staffWorkState(a.world))).toBe(JSON.stringify(staffWorkState(b.world)));
  });
});
