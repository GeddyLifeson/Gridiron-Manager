// The reputation panel folded from his record (E5.1): seasons against the public expectation, postseason wins,
// titles and firings, each resting on a real event in the save.
import { describe, expect, it } from 'vitest';
import type { WorldEvent } from '@gm/schema';
import { turnover, type loop } from '@gm/world';
import { bandsAbove, careerEvents, rankIn, userAudiences } from '../../../src/read-models/career/reputation-feed.ts';

const USER = 7;
function ev(id: number, type: string, season: number, teamId: number, payload: WorldEvent['payload'], actors: WorldEvent['actors'] = []): WorldEvent {
  return {
    id, type, when: { date: { seasonYear: season, dayIndex: 300 }, period: null, clockTenths: null }, competitionId: 1,
    where: { teamId, venueId: null }, actors, subjects: [], payload, witnesses: { kind: 'public' }, causeId: null, tier: 1, source: 'sim', notability: 0,
  } as unknown as WorldEvent;
}
/** Only what the feed reads of a world: the log by type and person, system state and the date. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeWorld(rows: WorldEvent[], year: number, extra: { competitions?: any[]; jobs?: Map<number, any>; staffSeasons?: any[] } = {}): loop.LiveWorld {
  return {
    systemState: new Map(), date: { seasonYear: year, dayIndex: 10 }, competitions: extra.competitions ?? [], jobs: extra.jobs ?? new Map(), staffSeasons: extra.staffSeasons ?? [],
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
    expect(evs.filter((e) => e.type !== 'game_played').map((e) => e.type)).toEqual(['season_finished', 'postseason_game', 'postseason_game', 'postseason_game', 'championship_won']);
    expect(evs.filter((e) => e.type === 'game_played').length).toBe(14);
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

  it('ranks his unit in the competition (E5.2.2 top five) as a coordinator and both sides as head coach', () => {
    const line = (id: number, team: number, pf: number, pa: number): WorldEvent => ev(id, 'team_season_finished', 2000, team, { season: 2000, games: 10, wins: 5, losses: 5, points_for: pf, points_against: pa });
    const rows = Array.from({ length: 8 }, (_, i) => line(60 + i, 10 + i, 200 + i * 10, 300 - i * 10)); // team 17 best on both
    const comp = { id: 1, teamIds: rows.map((r) => r.where.teamId) };
    expect(rankIn(5, [1, 5, 9, 9], true)).toBe(3);
    expect(rankIn(5, [1, 5, 9, 9], false)).toBe(2);
    const oc = fakeWorld(rows, 2001, { competitions: [comp] });
    turnover.noteSeason(oc, { season: 2000, teamId: 17, competitionId: 1, rung: 7, headCoach: false, side: 'offense', games: 10, wins: 5, expectedWins: 5, postseasonWins: 0, title: false });
    const units = careerEvents(oc, USER).filter((e) => e.type === 'unit_ranked');
    expect(units.map((e) => [e.payload['category'], e.payload['rank']])).toEqual([['points_scored', 1]]);
    expect(userAudiences(oc, USER).find((x) => x.audience === 'peers')!.reasons).toContain('A unit in the top five of the league');
    const hc = fakeWorld(rows, 2001, { competitions: [comp] });
    turnover.noteSeason(hc, { season: 2000, teamId: 10, competitionId: 1, rung: 9, headCoach: true, side: 'head_coach', games: 10, wins: 5, expectedWins: 5, postseasonWins: 0, title: false });
    expect(careerEvents(hc, USER).filter((e) => e.type === 'unit_ranked').map((e) => e.payload['rank'])).toEqual([8, 8]);
    // A position coach keeps no unit line.
    const pc = fakeWorld(rows, 2001, { competitions: [comp] });
    turnover.noteSeason(pc, { season: 2000, teamId: 17, competitionId: 1, rung: 4, headCoach: false, side: 'offense', games: 10, wins: 5, expectedWins: 5, postseasonWins: 0, title: false });
    expect(careerEvents(pc, USER).some((e) => e.type === 'unit_ranked')).toBe(false);
  });

  it('a former assistant hired to a higher rung elsewhere raises his standing with coaches (E5.2.2, E5.4.2)', () => {
    const jobs = new Map([[100, { id: 100, rung: 4 }], [200, { id: 200, rung: 7 }], [300, { id: 300, rung: 3 }]]);
    const staffSeasons = [{ seasonYear: 2000, teamId: 3, headCoachId: USER, staffIds: [55, 66] }];
    const rows = [
      ev(41, 'team_season_finished', 2000, 3, { season: 2000, games: 10, wins: 5, losses: 5 }),
      ev(30, 'staff_hired', 1999, 3, { seatId: 100, years: 2 }, [{ personId: 55, role: 'subject' }]),
      ev(31, 'staff_hired', 1999, 3, { seatId: 100, years: 2 }, [{ personId: 66, role: 'subject' }]),
      ev(70, 'staff_hired', 2001, 9, { seatId: 200, years: 3 }, [{ personId: 55, role: 'subject' }]), // up: 4 -> 7
      ev(71, 'staff_hired', 2001, 8, { seatId: 300, years: 1 }, [{ personId: 66, role: 'subject' }]), // down: 4 -> 3
    ];
    const w = fakeWorld(rows, 2001, { jobs, staffSeasons });
    turnover.noteSeason(w, { season: 2000, teamId: 3, competitionId: 1, rung: 9, headCoach: true, side: 'head_coach', games: 10, wins: 5, expectedWins: 5, postseasonWins: 0, title: false });
    const up = careerEvents(w, USER).filter((e) => e.type === 'assistant_hired_up');
    expect(up.map((e) => [e.id, e.payload['assistantId'], e.actors[0]!.role])).toEqual([[70, 55, 'former_boss']]);
    const peers = userAudiences(w, USER).find((x) => x.audience === 'peers')!;
    expect(peers.regard).toBeGreaterThan(50);
    expect(peers.reasons).toContain('A former assistant hired to a bigger job');
  });
});
