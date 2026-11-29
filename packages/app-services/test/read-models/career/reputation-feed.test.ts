// The reputation panel folded from his record (E5.1): seasons against the public expectation, postseason wins,
// titles and firings, each resting on a real event in the save.
import { describe, expect, it } from 'vitest';
import type { WorldEvent } from '@gm/schema';
import { turnover, type loop } from '@gm/world';
import { bandsAbove, careerEvents, userAudiences } from '../../../src/read-models/career/reputation-feed.ts';

const USER = 7;
function ev(id: number, type: string, season: number, teamId: number, payload: WorldEvent['payload'], actors: WorldEvent['actors'] = []): WorldEvent {
  return {
    id, type, when: { date: { seasonYear: season, dayIndex: 300 }, period: null, clockTenths: null }, competitionId: 1,
    where: { teamId, venueId: null }, actors, subjects: [], payload, witnesses: { kind: 'public' }, causeId: null, tier: 1, source: 'sim', notability: 0,
  } as unknown as WorldEvent;
}
/** Only what the feed reads of a world: the log by type and person, system state and the date. */
function fakeWorld(rows: WorldEvent[], year: number): loop.LiveWorld {
  return {
    systemState: new Map(), date: { seasonYear: year, dayIndex: 10 },
    log: { ofType: (t: string) => rows.filter((r) => r.type === t), forPerson: (p: number) => rows.filter((r) => r.actors.some((a) => a.personId === p)) },
  } as unknown as loop.LiveWorld;
}

describe('reputation feed (E5.1, E5.2)', () => {
  it('bands use the E4.1.1 win-share cuts', () => {
    expect(bandsAbove(12, 9, 17)).toBe(2); // 0.71 contend vs 0.53 winning record
    expect(bandsAbove(5, 9, 17)).toBe(-2); // 0.29 show progress vs 0.53
    expect(bandsAbove(9, 9.2, 17)).toBe(0);
    expect(bandsAbove(0, 0, 0)).toBe(0);
  });

  it('a season above expectation and a title raise owners and fans; the rows point at the season event', () => {
    const w = fakeWorld([ev(41, 'team_season_finished', 2000, 3, { season: 2000, wins: 14 })], 2001);
    turnover.noteSeason(w, { season: 2000, teamId: 3, competitionId: 1, rung: 9, headCoach: true, games: 17, wins: 14, expectedWins: 8, postseasonWins: 3, title: true });
    const evs = careerEvents(w, USER);
    expect(evs.map((e) => e.type)).toEqual(['season_finished', 'postseason_game', 'postseason_game', 'postseason_game', 'championship_won']);
    expect(evs.every((e) => e.id === 41)).toBe(true);
    const a = userAudiences(w, USER);
    const owners = a.find((x) => x.audience === 'administrators_and_owners')!;
    expect(owners.regard).toBeGreaterThan(50);
    expect(owners.reasons).toContain('A championship');
    expect(a.find((x) => x.audience === 'fans')!.regard).toBeGreaterThan(50);
  });

  it('a firing lowers owners; an assistant season reaches owners only from the rung where his name carries (E5.7.1)', () => {
    const fired = ev(52, 'coach_fired', 2001, 3, { seatId: 1, midSeason: false }, [{ personId: USER, role: 'subject' }]);
    const w = fakeWorld([ev(41, 'team_season_finished', 2000, 3, { season: 2000 }), fired], 2002);
    turnover.noteSeason(w, { season: 2000, teamId: 3, competitionId: 1, rung: 2, headCoach: false, games: 17, wins: 3, expectedWins: 9, postseasonWins: 0, title: false });
    // A rung-2 assistant: owners never hear of him, his bad season or his release.
    expect(userAudiences(w, USER).find((x) => x.audience === 'administrators_and_owners')!.regard).toBe(50);
    // A coordinator let go: owners hear (E5.7.1 public reach from rung 7).
    turnover.noteExit(w, { teamId: 3, seatId: 1, rung: 7, midSeason: false, role: 'coordinator' });
    (w.systemState.get(turnover.USER_SECURITY_KEY) as { exits: { season: number }[] }).exits[0]!.season = 2001;
    const owners = userAudiences(w, USER).find((x) => x.audience === 'administrators_and_owners')!;
    expect(owners.regard).toBeLessThan(50);
    expect(owners.reasons).toEqual(['Let go after results fell short']);
  });
});
