// Accepted film corrections reach the week (N1.5.1 to H4 meetings and H3 practice; week-loop/film-corrections.ts):
// which block carries out which fix, practice flags within the G-65 limit, the film room's pending and taught
// record (saved with the room), and the week loop's meetings and walkthroughs reporting what they carried out.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { season as seasons } from '@gm/world';
import { field } from '@gm/engine-core';
import { practice as pr } from '@gm/league';
import type { TrajectoryRecord } from '@gm/schema';
import { SeasonPlay } from '../../src/play/index.ts';
import { PracticeDesk } from '../../src/play/practice-desk.ts';
import {
  SeatFilmRoom, SeatWeekLoop, meetingItems, walkthroughItems, withCorrections, fixPlace, type WeekCorrection, type CorrectionTaught,
} from '../../src/week-loop/index.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const SEED = '3a5c7e9b1d2f4608';
const PATH: TrajectoryRecord = { formatVersion: 0, firstTick: 0, tickCount: 3, buffer: new Uint8Array([1, 2, 3]) };

const item = (key: string, unit: WeekCorrection['unit'], fix: WeekCorrection['fix'], personIds: number[] = [7]): WeekCorrection =>
  ({ key, gameId: 1, id: key, unit, concept: 'c', cause: 'technique', fix, personIds });

describe('accepted film corrections in the week', () => {
  it('each fix has its place: meetings, walkthroughs, individual periods, or the coach', () => {
    expect(fixPlace('meeting_cutup')).toBe('meeting');
    expect(fixPlace('simpler_rule')).toBe('meeting');
    expect(fixPlace('walkthrough')).toBe('walkthrough');
    expect(fixPlace('individual_drill')).toBe('individual');
    expect(fixPlace('drop_play')).toBe('coach');
    expect(fixPlace('change_call')).toBe('coach');
  });

  it('a meeting carries out its units\' meeting items; a walkthrough block its walkthrough items', () => {
    const items = [item('o', 'offense', 'meeting_cutup'), item('d', 'defense', 'simpler_rule'), item('k', 'special_teams', 'meeting_cutup'),
      item('w', 'offense', 'walkthrough'), item('x', 'offense', 'drop_play'), item('none', 'offense', 'meeting_cutup', [])];
    const keys = (l: WeekCorrection[]) => l.map((c) => c.key);
    expect(keys(meetingItems(items, { type: 'team_meeting', attendees: ['team'], leader: 'head_coach' }))).toEqual(['o', 'd', 'k']);
    expect(keys(meetingItems(items, { type: 'unit_meeting', attendees: ['offense'], leader: 'off_coordinator' }))).toEqual(['o']);
    expect(keys(meetingItems(items, { type: 'position_meeting', attendees: ['quarterbacks'], leader: 'position_coaches' }))).toEqual(['o']);
    expect(keys(meetingItems(items, { type: 'unit_meeting', attendees: ['team'], leader: 'st_coordinator' }))).toEqual(['k']);
    expect(keys(meetingItems(items, { type: 'position_meeting', attendees: ['staff'], leader: 'head_coach' }))).toEqual([]);
    expect(keys(walkthroughItems(items, { type: 'walkthrough', attendees: ['team'], leader: 'head_coach' }))).toEqual(['w']);
  });

  it('practice flags the players in a period of the fix kind where they practise, within the flag limit', () => {
    const desk = new PracticeDesk(() => 'pro', () => () => undefined);
    const practice = desk.staffPlan(10, 2026, 3).practice;
    const individual = practice.periods.find((p) => pr.periodType(p.type).kind === 'individual')!;
    const roster = ['1', '2', '3', '4', '5', '6', '7'];
    const playersOf = (per: pr.Period) => (per.number === individual.number || pr.periodType(per.type).kind === 'team' ? roster : []);
    const items = [item('a', 'offense', 'individual_drill', [1, 2]), item('b', 'defense', 'individual_drill', [3]), item('c', 'offense', 'individual_drill', [99]),
      item('d', 'offense', 'walkthrough', [4]), item('e', 'offense', 'meeting_cutup', [5])];
    const r = withCorrections(practice, items, playersOf, 2);
    // a fills the period's two flags; b finds no room; c's player is not at practice; the staff week has no walkthrough period.
    expect(r.placed).toEqual(['a']);
    expect(r.practice.periods.find((p) => p.number === individual.number)!.corrections).toEqual(['1', '2']);
    expect(practice.periods.find((p) => p.number === individual.number)!.corrections ?? []).toEqual([]); // the plan is not changed in place
    expect(withCorrections(practice, items, playersOf, 3).placed).toEqual(['a', 'b']);
    // The flags fit the practice checker's limit.
    expect(pr.validatePractice(r.practice, 'pro').filter((p) => p.code === 'too_many_corrections')).toEqual([]);
  });

  it('the film room lists accepted items until a block carries them out, and keeps that record in its save', () => {
    const game = seasons.createRealGameCore('pro_2026');
    const fixture = { gameId: 21, week: 1, phase: 'regular' as const, home: 3, away: 9, neutralSite: false, conferenceGame: false, dayIndex: null, kickoffMinute: null, postKey: null };
    const input = seasons.fixtureInput(game, fixture, '00ff00ff00ff00ff');
    const res = game.simulate(input);
    const room = new SeatFilmRoom(3, '00ff00ff00ff00ff');
    room.file({ records: res.records, geometry: field.fieldGeometry(game.rules), params: game.params, input, trajectory: () => PATH, teams: [3, 9] });
    const list = [...room.corrections(21).shown, ...room.corrections(21).more];
    expect(list.length).toBeGreaterThan(1);
    expect(room.pendingCorrections()).toEqual([]); // nothing accepted yet
    const [a, b] = list as [typeof list[number], typeof list[number]];
    room.send('FilmSetCorrection', { gameId: 21, correctionId: a.id, state: 'accepted' });
    room.send('FilmSetCorrection', { gameId: 21, correctionId: b.id, state: 'accepted' });
    const pending = room.pendingCorrections();
    expect(pending.map((c) => c.key)).toEqual([`21:${a.id}`, `21:${b.id}`]);
    expect(pending[0]!.fix).toBe(a.fix);

    const v = room.version;
    const t: CorrectionTaught = { how: 'meeting', season: 2026, week: 2, at: 'blk' };
    room.correctionFeed().taught([`21:${a.id}`, '21:not-accepted'], t);
    expect(room.version).toBe(v + 1);
    expect(room.pendingCorrections().map((c) => c.key)).toEqual([`21:${b.id}`]);
    expect(room.taughtOf(21, a.id)).toEqual(t);
    expect(room.taughtOf(21, 'not-accepted')).toBeNull();

    const back = SeatFilmRoom.restore(room.save());
    expect(back.taughtOf(21, a.id)).toEqual(t);
    expect(back.pendingCorrections().map((c) => c.key)).toEqual([`21:${b.id}`]);
    // A save from before the record (no `taught`) loads with nothing carried out.
    const { taught: _drop, ...old } = room.save().work;
    expect(SeatFilmRoom.restore({ work: old, games: room.save().games }).pendingCorrections().length).toBe(2);
    // Pruning the game drops its record with it.
    room.prune(2030, 1);
    expect(room.taughtOf(21, a.id)).toBeNull();
  });

  it('the week loop\'s meetings and walkthroughs carry out the items and report them', () => {
    const built = seasons.buildSeason(CONTENT, 'pro_2026', { season: 2026, seedHex: SEED });
    const sp = SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: built.spec.teams[0]!.key });
    sp.advanceToGame();
    let open = [item('o', 'offense', 'meeting_cutup'), item('d', 'defense', 'simpler_rule'), item('w', 'offense', 'walkthrough'), item('x', 'offense', 'change_call')];
    const told: { keys: readonly string[]; t: CorrectionTaught }[] = [];
    const loop = SeatWeekLoop.open(sp, { corrections: { pending: () => open, taught: (keys, t) => { told.push({ keys, t }); open = open.filter((c) => !keys.includes(c.key)); } } })!;
    loop.toGameDay();
    const carried = loop.reports.flatMap((r) => ('corrections' in r && r.corrections ? r.corrections.map((k) => ({ k, kind: r.kind })) : []));
    expect(carried.filter((c) => c.kind === 'meeting').map((c) => c.k).sort()).toEqual(['d', 'o']);
    expect(carried.filter((c) => c.kind === 'walkthrough').map((c) => c.k)).toEqual(['w']);
    expect(open.map((c) => c.key)).toEqual(['x']); // the coach's own fix stays on the list
    expect(told.every((x) => x.t.season === 2026 && x.t.week === loop.ctx.week)).toBe(true);
    expect(told.find((x) => x.keys.includes('w'))!.t.how).toBe('practice');
  });
});
