// A coach's tie regions for his recruiting area (fact F-recruiting-area-0007): home region, teams he played on,
// staffs he served on, and the career user's background facts from before he entered the world.
import { describe, expect, it } from 'vitest';
import { NAMES, loop, setup, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import { teamRegions, tieRegions } from '../../src/recruiting/index.ts';

function fake(): loop.LiveWorld {
  const events = [
    { type: 'user_background', where: { teamId: 4 }, actors: [{ personId: 7 }], payload: { kind: 'played' } },
    { type: 'user_background', where: { teamId: 5 }, actors: [{ personId: 7 }], payload: { kind: 'worked' } },
    { type: 'user_background', where: { teamId: null }, actors: [{ personId: 7 }], payload: { kind: 'worked' } },
    { type: 'user_background', where: { teamId: 6 }, actors: [{ personId: 8 }], payload: { kind: 'worked' } },
  ];
  return {
    people: new Map([[7, { life: { homeRegion: 'OH' } }], [8, { life: { homeRegion: '' } }]]),
    places: [{ id: 1, region: 'TX' }, { id: 2, region: 'GA' }, { id: 3, region: 'FL' }, { id: 4, region: 'MI' }, { id: 5, region: 'CA' }, { id: 6, region: 'NY' }]
      .map((p) => ({ ...p, climateId: `loc${p.id}` })),
    placeOfTeam: new Map([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [9, 99]]),
    staffSeasons: [
      { seasonYear: 2020, teamId: 1, headCoachId: 7, staffIds: [8] },
      { seasonYear: 2021, teamId: 1, headCoachId: 3, staffIds: [7] },
      { seasonYear: 2021, teamId: 9, headCoachId: null, staffIds: [7] },
    ],
    rosterSeasons: new Map([['2012:2', [7, 11]], ['2013:2', [7]], ['2014:3', [8]]]),
    log: { ofType: (t: string) => events.filter((e) => e.type === t) },
  } as unknown as loop.LiveWorld;
}

describe('coach tie regions (fact F-recruiting-area-0007)', () => {
  it('reads home, played and coached regions once each, with the user background facts', () => {
    const w = fake();
    expect(tieRegions(w, 7)).toEqual([
      { region: 'CA', kind: 'coached' },
      { region: 'GA', kind: 'played' },
      { region: 'MI', kind: 'played' },
      { region: 'OH', kind: 'home' },
      { region: 'TX', kind: 'coached' },
    ]);
    // No home region, an assistant chair and a roster season; another person's background does not count.
    expect(tieRegions(w, 8)).toEqual([{ region: 'FL', kind: 'played' }, { region: 'NY', kind: 'coached' }, { region: 'TX', kind: 'coached' }]);
    expect(tieRegions(w, 12)).toEqual([]);
    expect(teamRegions(w).has(9)).toBe(false);
  });

  it('maps a team to its reference location state and drops home regions that are not area codes', () => {
    const w = fake();
    const regions = teamRegions(w, new Map([['loc1', 'OK'], ['loc2', 'AL']]));
    expect(regions.get(1)).toBe('OK');
    expect(regions.get(2)).toBe('AL');
    expect(regions.get(3)).toBe('FL');
    const states = new Set(['OK', 'AL', 'MI', 'CA']);
    expect(tieRegions(w, 7, regions, (r) => states.has(r))).toEqual([
      { region: 'AL', kind: 'played' }, { region: 'CA', kind: 'coached' }, { region: 'MI', kind: 'played' }, { region: 'OK', kind: 'coached' },
    ]);
  });

  it('gives every team of a generated world the region of its place', () => {
    const w = loop.createWorld({ setup: setup(), content: trimmed(), names: NAMES, eventTypes: turnover.TURNOVER_EVENT_TYPES });
    const content = trimmed();
    const states = new Map(content.locations.filter((l) => l.state).map((l) => [l.id, l.state!]));
    const regions = teamRegions(w, states);
    for (const t of w.teams) {
      const place = w.places.find((p) => p.id === w.placeOfTeam.get(t.id))!;
      expect(regions.get(t.id)).toBe(states.get(place.climateId) ?? place.region);
    }
    const coach = [...w.jobs.values()].find((j) => j.holderPersonId !== null)!;
    w.staffSeasons.push({ seasonYear: w.date.seasonYear, teamId: coach.teamId, headCoachId: null, staffIds: [coach.holderPersonId!] });
    expect(tieRegions(w, coach.holderPersonId!, regions)).toContainEqual({ region: regions.get(coach.teamId)!, kind: 'coached' });
  });
});
