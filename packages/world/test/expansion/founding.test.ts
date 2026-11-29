// The founding process: forming a group, convincing partner groups, application rules, review, vote, award.
import { describe, expect, it } from 'vitest';
import * as ex from '../../src/expansion/index.ts';

const RULES: ex.FoundingRules = { minControllerEquity: 0.3, homeTerritoryMiles: 75, awardToFirstSeason: 2, shape: { minDivisionSize: 4, maxDivisionSize: 6, maxNewTeams: 8 } };
const LEAGUE31: ex.LeagueNow = { teams: 31, conferences: 2, divisionsPerConference: 3 };
const LEAGUE30: ex.LeagueNow = { teams: 30, conferences: 2, divisionsPerConference: 3 };
const mk = (placeId: number, tier = 3): ex.Market => ({ placeId, name: `P${placeId}`, marketTier: tier, latitude: 35 + placeId, longitude: -90 });
const W: ex.PitchWeights = { base: 0.05, reputation: 0.35, market: 0.25, repeat: 0.05 };

function ready(g: ex.FoundingGroup) {
  g.stadium = 'new';
  ex.setOwnership(g, { controller: 'investor', controllerEquity: 0.3, userEquity: 0.1 });
}

describe('founding a club', () => {
  it('lists open markets without a club, best tier first', () => {
    const m = ex.openMarkets([mk(1, 2), mk(2, 5), mk(3, 4)], new Set([3]));
    expect(m.map((x) => x.placeId)).toEqual([2, 1]);
  });
  it('a 31-club league admits a lone club; a 30-club league needs a partner first', () => {
    const solo = ex.openGroup(1, 77, 1, mk(1), 2030); ready(solo);
    expect(ex.applicationProblems(solo, LEAGUE31, RULES)).toEqual([]);
    const g = ex.openGroup(2, 77, 1, mk(1), 2030); ready(g);
    expect(ex.applicationProblems(g, LEAGUE30, RULES)).toEqual(['1 new club(s) would leave the divisions uneven']);
    expect(ex.pitchPartner(g, mk(2), 1, 0.0, W)).toBe(true);
    expect(ex.applicationProblems(g, LEAGUE30, RULES)).toEqual([]);
    expect(ex.shapeAfter(g, LEAGUE30, RULES)).toEqual({ conferences: 2, divisionsPerConference: 4, teamsPerDivision: 4 });
  });
  it('needs a controlling owner at the league minimum and a stadium plan', () => {
    const g = ex.openGroup(3, 77, 1, mk(1), 2030);
    const p = ex.applicationProblems(g, LEAGUE31, RULES);
    expect(p).toContain('no controlling owner');
    expect(p).toContain('no stadium plan');
    ex.setOwnership(g, { controller: 'investor', controllerEquity: 0.2, userEquity: 0.1 });
    expect(ex.applicationProblems(g, LEAGUE31, RULES).join()).toMatch(/requires 30/);
  });
  it('pitch chances rise with reputation and market and fall with repeats', () => {
    expect(ex.pitchChance(1, 5, 0, W)).toBeCloseTo(0.65);
    expect(ex.pitchChance(0, 1, 0, W)).toBeCloseTo(0.05);
    expect(ex.pitchChance(0, 1, 3, W)).toBe(0);
  });
  it('runs application, review, vote and award with the lead time', () => {
    const g = ex.openGroup(4, 77, 1, mk(1), 2030); ready(g);
    ex.apply(g, LEAGUE31, RULES, 2030, 7e10);
    ex.committeeReview(g, 1, 0);
    expect(g.stage).toBe('recommended');
    ex.recordVote(g, true, 2030, RULES);
    expect(g.stage).toBe('awarded');
    expect(g.firstSeason).toBe(2032);
  });
  it('a turned-down group may reform and keeps its partners', () => {
    const g = ex.openGroup(5, 77, 1, mk(1), 2030); ready(g);
    ex.pitchPartner(g, mk(2), 1, 0, W);
    ex.apply(g, LEAGUE30, RULES, 2030, 7e10);
    ex.committeeReview(g, -1, 0);
    ex.recordVote(g, false, 2030, RULES);
    expect(g.stage).toBe('rejected');
    ex.reform(g);
    expect(g.stage).toBe('forming');
    expect(g.partners[0]!.committed).toBe(true);
  });
  it('splits fees equally among existing clubs', () => {
    expect(ex.feeShareCents(700, 2, 28)).toBe(50);
  });
  it('flags clubs whose home territory a market invades', () => {
    expect(ex.territoryConflicts({ latitude: 40, longitude: -75 }, [{ teamId: 9, latitude: 40.5, longitude: -75 }, { teamId: 8, latitude: 45, longitude: -75 }], 75)).toEqual([9]);
  });
});
