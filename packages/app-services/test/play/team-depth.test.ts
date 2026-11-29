// The seat team's depth chart in the live world (career-wiring audit item 7): the staff's opening chart over a
// 53-man roster fills every unit with the right positions, edits are saved in the world, departed players drop off,
// and the season session plays the seat's game from the chart.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';
import { season as seasons } from '@gm/world';
import { depth } from '@gm/league';
import { SeasonPlay, DEPTH_CHART_KEY, editSeatDepth, seatChart, seatDepthOf, seatDepthView } from '../../src/play/index.ts';
import { STANDARD_UNITS } from '../../src/read-models/depth-chart/index.ts';

// A 53-man pro roster by catalogue position (ids by position block).
const COUNTS: [string, number][] = [
  ['QB', 3], ['RB', 4], ['FB', 1], ['WR', 6], ['TE', 3], ['OT', 4], ['IOL', 5], ['EDGE', 5], ['DT', 4], ['LB', 6], ['CB', 6], ['S', 3], ['K', 1], ['P', 1], ['LS', 1],
];
function stubWorld() {
  const people = new Map<number, unknown>();
  const roster: number[] = [];
  let id = 100;
  for (const [position, n] of COUNTS) {
    for (let i = 0; i < n; i++, id++) {
      roster.push(id);
      // Service falls with depth in the block, so the first of each block is the most experienced.
      people.set(id, { id, name: { first: position, last: String(i + 1), suffix: null }, playing: { position, eligibility: { pro: { accruedSeasons: 10 - i } } } });
    }
  }
  return { people, rosters: new Map([[7, roster]]), systemState: new Map<string, unknown>(), date: { seasonYear: 2026, dayIndex: 200 }, week: 1 } as never;
}
const posOf = (w: { people: Map<number, { playing: { position: string } }> }, id: number | undefined) => (id === undefined ? undefined : w.people.get(id)!.playing.position);

describe('seat depth chart', () => {
  it('the opening chart puts the best of each position at his own job, packages and special teams included', () => {
    const w = stubWorld();
    const c = seatChart(w, 7);
    expect(c.units['off:11']!.QB![0]).toBe(100);
    expect(posOf(w as never, c.units['off:11']!.LT![0])).toBe('OT');
    expect(posOf(w as never, c.units['off:11']!.C![0])).toBe('IOL');
    expect(posOf(w as never, c.units['def:base']!.LDE![0])).toBe('EDGE');
    expect(posOf(w as never, c.units['def:base']!.LDT![0])).toBe('DT');
    expect(posOf(w as never, c.units['def:nickel']!.NB![0])).toBe('CB');
    expect(posOf(w as never, c.units['off:21']!.FB![0])).toBe('FB');
    expect(posOf(w as never, c.units['st:punt']!.P![0])).toBe('P');
    expect(posOf(w as never, c.units['st:field_goal']!.K![0])).toBe('K');
    expect(posOf(w as never, c.units['st:field_goal']!.LS![0])).toBe('LS');
    const view = seatDepthView(w, 7, 'pro', 'pro_2026');
    expect(view.onField).toBe(11);
    // Every unit yields eleven different players: no unit problem on a full roster.
    expect(view.problems.filter((p) => p.leaf === 'M2.1.1')).toEqual([]);
    for (const u of STANDARD_UNITS) {
      const lists = depth.resolveUnit(c, STANDARD_UNITS, u.unitId).lists;
      const firsts = u.jobs.map((jd) => lists[jd.job]?.[0]);
      expect(firsts.every((x) => x !== undefined), u.unitId).toBe(true);
      expect(new Set(firsts).size, u.unitId).toBe(11);
    }
  });

  it('an edit is saved in the world; a refused one is not; a departed player drops off the chart', () => {
    const w = stubWorld() as { systemState: Map<string, unknown>; rosters: Map<number, number[]> };
    expect(editSeatDepth(w as never, 7, 'pro', 'pro_2026', { kind: 'move', unitId: 'off:11', job: 'QB', personId: 101, toIndex: 0 })).toBeNull();
    expect(w.systemState.has(DEPTH_CHART_KEY)).toBe(true);
    expect(seatChart(w as never, 7).units['off:11']!.QB![0]).toBe(101);
    expect(editSeatDepth(w as never, 7, 'pro', 'pro_2026', { kind: 'add', unitId: 'off:11', job: 'NOPE', personId: 101 })).toMatch(/M2\.1\.1/);
    w.rosters.set(7, w.rosters.get(7)!.filter((id) => id !== 101));
    expect(seatChart(w as never, 7).units['off:11']!.QB![0]).toBe(100);
  });

  it('the season session plays the seat game from the opening chart', () => {
    const ROOT = resolvePath(import.meta.dirname, '../../../..');
    const read = (...p: string[]) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
    const content: seasons.LeagueContent = {
      proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
      college: read('packages', 'football-content', 'data', 'world', 'college.json'),
      proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
      collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
    };
    const built = seasons.buildSeason(content, 'pro_2026', { season: 2026, seedHex: '3a5c7e9b1d2f4608' });
    const play = SeasonPlay.start(content, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: '3a5c7e9b1d2f4608', resolver: 'reference', seatTeamKey: built.spec.teams[0]!.key });
    const w = stubWorld();
    const d = seatDepthOf(w, 7);
    play.setDepthChart(d);
    if (!play.nextSeatGame()) play.advanceToGame();
    const outcome = play.delegateGame();
    expect(outcome.plays).toBeGreaterThan(50);
  }, 300_000);
});
