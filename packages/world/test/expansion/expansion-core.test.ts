// Expansion arithmetic: even league shapes, realignment, the owners' vote and the expansion draft.
import { describe, expect, it } from 'vitest';
import { equalShapes, expansionNeed, groupFits, isEven, teamsIn } from '../../src/expansion/shape.ts';
import { realign, type AlignTeam } from '../../src/expansion/realign.ts';
import { milesBetween, runVote, votesNeeded, type VoteInput } from '../../src/expansion/vote.ts';
import { draftProblems, exposedLists, runExpansionDraft, type DraftRules } from '../../src/expansion/draft.ts';

const LIMITS = { minDivisionSize: 4, maxDivisionSize: 6, maxNewTeams: 8 };

describe('even league shapes', () => {
  it('finds the 32-club shape of two conferences, four divisions of four', () => {
    expect(equalShapes(32, 2, LIMITS)).toContainEqual({ conferences: 2, divisionsPerConference: 4, teamsPerDivision: 4 });
    expect(isEven(32, 2, LIMITS)).toBe(true);
    expect(isEven(31, 2, LIMITS)).toBe(false);
  });
  it('a 31-club league needs one more (the 2002 step to 32)', () => {
    const need = expansionNeed({ teams: 31, conferences: 2, divisionsPerConference: 3 }, LIMITS);
    expect(need?.newTeams).toBe(1);
    expect(teamsIn(need!.shape)).toBe(32);
  });
  it('a 32-club league with divisions of 4 to 6 needs four (36 = 2 x 3 x 6), never a lone club', () => {
    const need = expansionNeed({ conferences: 2, divisionsPerConference: 4, teamsPerDivision: 4 }, LIMITS);
    expect(need).toEqual({ newTeams: 4, shape: { conferences: 2, divisionsPerConference: 3, teamsPerDivision: 6 }, keepsDivisions: false });
    expect(groupFits({ conferences: 2, divisionsPerConference: 4, teamsPerDivision: 4 }, 1, LIMITS)).toBeNull();
    expect(groupFits({ conferences: 2, divisionsPerConference: 4, teamsPerDivision: 4 }, 8, LIMITS)).toEqual({ conferences: 2, divisionsPerConference: 4, teamsPerDivision: 5 });
  });
  it('regroups divisions when only a new division count gives an even shape', () => {
    const need = expansionNeed({ teams: 28, conferences: 2, divisionsPerConference: 2 }, { minDivisionSize: 4, maxDivisionSize: 8, maxNewTeams: 8 });
    expect(need?.newTeams).toBe(2);
    expect(need?.shape.divisionsPerConference).toBe(3);
  });
  it('answers null when no count up to the ceiling fits', () => {
    expect(expansionNeed({ teams: 10, conferences: 2, divisionsPerConference: 1 }, { minDivisionSize: 20, maxDivisionSize: 20, maxNewTeams: 4 })).toBeNull();
  });
});

describe('realignment', () => {
  const grid = (n: number, conference: (i: number) => number | null, division: (i: number) => number | null): AlignTeam[] =>
    Array.from({ length: n }, (_, i) => ({ teamId: i + 1, latitude: 30 + (i % 4) * 3, longitude: -120 + i * 2, conference: conference(i), division: division(i) }));
  it('keeps existing divisions when the count is unchanged and puts new clubs in divisions with room', () => {
    const teams = grid(16, (i) => (i < 14 ? i % 2 : null), (i) => (i < 14 ? Math.floor(i / 2) % 2 : null));
    const a = realign(teams, { conferences: 2, divisionsPerConference: 2, teamsPerDivision: 4 });
    expect(a.flat(2).sort((x, y) => x - y)).toEqual(teams.map((t) => t.teamId));
    for (const conf of a) for (const div of conf) expect(div.length).toBe(4);
    for (const t of teams.filter((x) => x.conference !== null)) expect(a[t.conference!]![t.division!]).toContain(t.teamId);
  });
  it('regroups by geography when the division count changes, every club keeping its conference', () => {
    const teams = grid(12, (i) => (i < 10 ? i % 2 : null), (i) => (i < 10 ? 0 : null));
    const a = realign(teams, { conferences: 2, divisionsPerConference: 2, teamsPerDivision: 3 });
    for (const conf of a) for (const div of conf) expect(div.length).toBe(3);
    for (const t of teams.filter((x) => x.conference !== null)) expect(a[t.conference!]!.flat()).toContain(t.teamId);
  });
  it('refuses a team count that does not fill the shape', () => {
    expect(() => realign(grid(5, () => 0, () => 0), { conferences: 1, divisionsPerConference: 1, teamsPerDivision: 4 })).toThrow();
  });
});

describe('owners vote', () => {
  it('needs three-fourths rounded up', () => {
    expect(votesNeeded(32, 0.75)).toBe(24);
    expect(votesNeeded(30, 0.75)).toBe(23);
  });
  it('measures distance in miles', () => {
    const d = milesBetween({ latitude: 40, longitude: -75 }, { latitude: 41, longitude: -75 });
    expect(d).toBeGreaterThan(68);
    expect(d).toBeLessThan(70);
  });
  const owners = Array.from({ length: 32 }, (_, i) => ({ teamId: i + 1, latitude: 25 + (i % 8) * 3, longitude: -122 + i * 1.6 }));
  const base: VoteInput = {
    owners, markets: [{ latitude: 10, longitude: -10 }], feePerClubCents: 0, sharedRevenuePerClubCents: 100, horizonYears: 10,
    homeTerritoryMiles: 75, approvalShare: 0.75, committeeRecommends: false, newStadiums: false, weights: { committee: 0, stadium: 0, spread: 0.0001 },
  };
  it('fails when the fee does not pay for the smaller shares, passes when it does', () => {
    expect(runVote(base, () => 0).passed).toBe(false);
    const fee = 10 * 100 * 2; // more than the ten years of one-33rd lost by each of 32 clubs
    expect(runVote({ ...base, feePerClubCents: fee * 32 }, () => 0).passed).toBe(true);
  });
  it('an owner whose territory is invaded votes no', () => {
    const r = runVote({ ...base, feePerClubCents: 1e9, markets: [{ latitude: owners[0]!.latitude, longitude: owners[0]!.longitude + 0.5 }] }, () => 0);
    expect(r.ballots[0]).toMatchObject({ yes: false, reason: 'territory' });
    expect(r.passed).toBe(true);
  });
});

describe('expansion draft', () => {
  const rules: DraftRules = { unprotectedPerClub: 5, maxTakenPerClub: 1, minPicks: 3, maxPicks: 10, minCapCents: null };
  const rosters = new Map(Array.from({ length: 6 }, (_, t) => [t + 1, Array.from({ length: 10 }, (_, i) => (t + 1) * 100 + i)] as const));
  const value = (_team: number, id: number) => id % 100;
  it('exposes each club\'s lowest-valued players', () => {
    const ex = exposedLists(rosters, value, rules);
    expect(ex).toHaveLength(30);
    expect(ex.filter((e) => e.fromTeamId === 1).map((e) => e.personId).sort()).toEqual([100, 101, 102, 103, 104]);
  });
  it('alternates picks, respects per-club losses and ceilings, and meets floors', () => {
    const ex = exposedLists(rosters, value, rules);
    const picks = runExpansionDraft([901, 902], ex, rules, value, () => 1e9);
    expect(picks.map((p) => p.toTeamId).slice(0, 4)).toEqual([901, 902, 902, 901]);
    expect(draftProblems([901, 902], picks, rules, false)).toEqual([]);
    expect(picks.filter((p) => p.toTeamId === 901)).toHaveLength(3);
    expect(new Set(picks.map((p) => p.fromTeamId)).size).toBe(picks.length);
  });
  it('meets the floor on cap money alone (2002: 30 players or 38 percent of the cap)', () => {
    const ex = exposedLists(rosters, value, rules);
    const r2 = { ...rules, minPicks: 30, maxPicks: 42, minCapCents: 200 };
    const picks = runExpansionDraft([901, 902], ex, r2, value, () => 1e9, () => 100);
    expect(picks.filter((p) => p.toTeamId === 901)).toHaveLength(2);
    expect(draftProblems([901, 902], picks, r2, false, () => 100)).toEqual([]);
  });
});
