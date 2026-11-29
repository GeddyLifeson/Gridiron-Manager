// The staff work week shown to the player (S3.1.1 week screen, O7.3.1): the task list and forms read through the
// view; a breakdown handed in through the screen command reaches the opponent study as entered (S3.3.1 rule 4,
// SW-8); his duty hours sit in his planned week with the boss's required hours as the floor (E7, SW-7).
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { ladder } from '@gm/career';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, opponentTagsOf, staffFormView, staffWorkCommand, staffWorkState, staffWorkView, tagsFromRow } from '../../src/play/index.ts';
import { careerHost } from '../../src/read-models/career/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { staffOf } from '../../src/play/team-delegation.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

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

describe('staff work week on the screen', () => {
  it('lists his tasks, opens the tag form, and a hand-in reaches the opponent study as entered', () => {
    const { y, world, seatId } = careerWithTagger();
    for (let i = 0; i < 3; i++) y.delegateWeek();
    const ctx = y.staffWorkContext();
    const view = staffWorkView(ctx)!;
    expect(view).not.toBeNull();
    expect(view.seatId).toBe(seatId);
    const tag = view.tasks.find((t) => t.kind === 'tagging')!;
    expect(tag.form).toBe('rows');
    expect(tag.handedIn).toBe(false);
    expect(view.hours).toBeGreaterThan(0);
    // The week already graded once (weeks 1 and 2 were left undone, so the list carries last week's grades).
    expect(view.last).not.toBeNull();

    const form = staffFormView(ctx, tag.dutyId)!;
    if (form.kind !== 'rows') throw new Error('rows form');
    expect(form.saved).toBeNull();
    expect(form.fields).toContain('personnel');
    const field = form.fields.includes('coveragePost') ? 'coveragePost' : 'concept';
    // Nothing tagged yet: the staff's own charting stands.
    const st = staffWorkState(world);
    const t = st.open!.teams.find((x) => x.worldTeamId === st.plan!.teamId)!;
    expect(t.opponentSeasonId).not.toBeNull();
    expect(opponentTagsOf(ctx, t.opponentSeasonId!)).toBeNull();

    // He tags every play's coverage (or concept) with one value, the first row's personnel left blank.
    const pick = form.choices[field]![0]!;
    const answers = form.rows.map((r, i) => ({ ...r, [field]: pick, ...(i === 0 ? { personnel: '' } : {}) }));
    expect(staffWorkCommand(ctx, { kind: 'hand_in_rows', dutyId: tag.dutyId, answers })).toBe('ok');
    expect(staffWorkView(ctx)!.tasks.find((x) => x.dutyId === tag.dutyId)!.handedIn).toBe(true);
    const saved = staffFormView(ctx, tag.dutyId)!;
    if (saved.kind !== 'rows') throw new Error('rows form');
    expect(saved.saved![0]!['personnel']).toBeNull();

    const tags = opponentTagsOf(ctx, t.opponentSeasonId!)!;
    expect(tags.size).toBe(form.rows.length);
    const to = field === 'coveragePost' ? 'coverageFamily' : 'concept';
    for (const x of tags.values()) expect(x[to]).toBe(pick === 'none' ? null : pick);
    // The career year hands the same map to the seat's week loop.
    expect(y.opponentTagsOf(t.opponentSeasonId!)?.size).toBe(tags.size);
    expect(staffWorkCommand(ctx, { kind: 'hand_in_flags', dutyId: tag.dutyId, keys: [] })).toBe('wrong_shape');
  });

  it('charges his duty hours into his planned week, with the boss\'s required hours as the floor', () => {
    const { y, world } = careerWithTagger();
    for (let i = 0; i < 2; i++) y.delegateWeek();
    const plan = staffWorkState(world).plan!;
    expect(plan).toBeDefined();
    const dutyHours = plan.tasks.reduce((n, x) => n + x.hours, 0);
    expect(dutyHours).toBeGreaterThan(0);
    const life = careerHost(world, { week: () => 'game' }).life();
    const titles = new Set(ladder.DUTIES.duties.filter((d) => plan.tasks.some((x) => x.dutyId === d.id)).map((d) => d.title));
    for (const tt of titles) expect(life.template.some((r) => r.task === tt)).toBe(true);
    const total = life.template.reduce((n, r) => n + r.hours, 0);
    expect(total).toBeGreaterThanOrEqual(Math.round(dutyHours * 10) / 10 - 0.5);
  });
});

describe('tag rows to charted fields (SW-8)', () => {
  const play: ladder.FilmPlay = {
    ref: 'g1:5', gameId: 1, side: 'offense', down: 2, distanceYd: 6, yardsToGoalYd: 40, hash: 'left', personnel: '11', formation: 'trips', motion: null,
    playKind: 'dropback_pass', concept: 'mesh', protection: 'slide', front: null, rushers: null, coverageFamily: null, pressureDesign: null,
    yards: 4, success: true, forced: false, lookOnly: false,
  };
  it('takes down, hash and look fields as typed, turns a run tag on a pass into a run, and skips blanks and bands', () => {
    const t = tagsFromRow({ down: '3', distance: 'long', hash: 'right', zone: 'red', personnel: '12', formation: 'none', motion: null, runPass: 'run', concept: 'smash', protection: null, result: 'fail' }, play);
    expect(t).toEqual({ down: 3, hash: 'right', personnel: '12', formation: null, concept: 'smash', playKind: 'run' });
  });
  it('maps defensive tags and pressure words', () => {
    const d = { ...play, side: 'defense' as const };
    expect(tagsFromRow({ front: 'over', coveragePost: 'cover3', pressure: 'five_plus' }, d)).toEqual({ front: 'over', coverageFamily: 'cover3', pressureDesign: null });
    expect(tagsFromRow({ pressure: 'fire_zone', runPass: 'pass' }, d)).toEqual({ pressureDesign: 'fire_zone' });
  });
});
