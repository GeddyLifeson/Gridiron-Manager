import { deserialize, serialize } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import { COACH_POOL } from '../../src/generation/placement.ts';

// The user's job security (E4, K8.3.1 rule 2, K6.5.2): his head chair lives under the same weekly confidence,
// emergency and main reviews as every AI head coach; a firing takes his seat and goes on his record; he sees
// the E4.4.1 signs as dated facts, and as an assistant he hears his head coach's signs weakened by rung.

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);
const HEAD = 'pos:head_coach';

function build() {
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy() };
  const w = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES] });
  const pro = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').length;
  const col = w.teams.length - pro;
  const sys = loop.systemsFrom({
    games: loop.gamesStep(testSchedule, testGamePort()), leaving: loop.leavingStep(),
    cohorts: loop.cohortStep({
      scale: (x) => ({ topCollegeTeams: col, draftedCount: pro * (PRO_LOOKUP(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: turnover.coachEntrants(x), retiredWouldBeCoaches: 0 }),
      names: NAMES, positionMix: content.levels.pro.rosterMix, homeRegion: () => 'region',
    }),
    development: turnover.developmentStep(binding), moves: turnover.movesStep(binding, turnover.rosterMovesStep(binding)),
  }, 'test: not bound');
  return { w, sys };
}

let saved: Buffer | null = null;
function season() {
  if (!saved) { const b = build(); loop.runSeason(b.w, b.sys, testSchedule); saved = serialize(loop.checkpointData(b.w, 'test')); }
  const g = build();
  loop.restoreCheckpoint(g.w, deserialize(saved) as loop.WorldCheckpoint, 'test');
  return g;
}

/** The user takes the head chair of the first pro team after one season; the next season's first pass runs the offseason. */
function asHead() {
  const g = season();
  const team = g.w.teams.filter((t) => turnover.levelOfTeam(g.w, t.id) === 'pro').sort((a, b) => a.id - b.id)[0]!.id;
  loop.runWeek(g.w, g.sys); // the offseason pass, before he sits in the chair
  const job = [...g.w.jobs.values()].find((j) => j.teamId === team && j.positionId === HEAD)!;
  g.w.userPersonId = job.holderPersonId;
  return { ...g, team, seat: job.id, user: job.holderPersonId! };
}

/** Pushes his decider's confidence down to `value` (a run of bad results, without playing them). */
function setConfidence(w: loop.LiveWorld, team: number, value: number): void {
  const h = turnover.coachState(w).heads.get(team)!;
  (h as { conf: unknown }).conf = { ...h.conf, value, previousValue: value };
}

/** A coach in his third year after a low season: past the first-year grace (E4.3.1 year factor). */
function veteran(w: loop.LiveWorld, team: number): void {
  const h = turnover.coachState(w).heads.get(team)! as unknown as { yearOnJob: number; lowStreak: number };
  h.yearOnJob = 3; h.lowStreak = 2;
}

describe('user job security', () => {
  it('his confidence moves with results like any head coach', () => {
    const s = asHead();
    const before = turnover.coachState(s.w).heads.get(s.team)!.conf.value;
    for (let i = 0; i < 6; i++) loop.runWeek(s.w, s.sys);
    const h = turnover.coachState(s.w).heads.get(s.team)!;
    expect(h.personId).toBe(s.user);
    expect(h.conf.value).not.toBe(before);
    expect(h.conf.gamesOnJob).toBeGreaterThan(0);
  });

  it('the reviews can fire him: his seat empties, the exit is on his record, he stays out of the AI pool', () => {
    const s = asHead();
    let fired = false;
    // Seasons of results his decider cannot live with: the in-season or the main review lets him go.
    for (let season = 0; season < 4 && !fired; season++) {
      const weeks = testSchedule.weeksInSeason(s.w);
      while (s.w.week < weeks && !fired) {
        if (turnover.coachState(s.w).heads.get(s.team)?.personId === s.user) { veteran(s.w, s.team); setConfidence(s.w, s.team, 1); }
        loop.runWeek(s.w, s.sys);
        fired = s.w.jobs.get(s.seat)!.holderPersonId !== s.user;
      }
      if (fired) break;
      loop.runSeasonPoint(s.w, s.sys, { weeksInSeason: weeks });
      if (turnover.coachState(s.w).heads.get(s.team)?.personId === s.user) { veteran(s.w, s.team); setConfidence(s.w, s.team, 1); }
      loop.runWeek(s.w, s.sys); // the offseason pass holds the main review
      fired = s.w.jobs.get(s.seat)!.holderPersonId !== s.user;
    }
    expect(fired).toBe(true);
    expect([...s.w.jobs.values()].some((j) => j.teamId === s.team && j.holderPersonId === s.user)).toBe(false);
    expect(s.w.pools.get(COACH_POOL) ?? []).not.toContain(s.user);
    const exits = turnover.userSecurityOf(s.w).exits;
    expect(exits).toHaveLength(1);
    expect(exits[0]).toMatchObject({ kind: 'fired', teamId: s.team, seatId: s.seat, role: 'head_coach' });
    if (exits[0]!.midSeason) expect(s.w.jobs.get(s.seat)!.holding).toBe('interim');
  });

  it('signs about his own seat appear as dated facts while confidence sits low', () => {
    const s = asHead();
    for (let i = 0; i < 8; i++) {
      setConfidence(s.w, s.team, 40); // under every weekly band, above the emergency review line
      loop.runWeek(s.w, s.sys);
      if (s.w.jobs.get(s.seat)!.holderPersonId !== s.user) break;
    }
    const signs = turnover.userSecurityOf(s.w).signs;
    expect(signs.length).toBeGreaterThan(0);
    for (const x of signs) {
      expect(x.about).toBe('own');
      expect(x.teamId).toBe(s.team);
      expect(x.season).toBe(s.w.date.seasonYear);
    }
  });

  it('as a senior assistant he hears some of his head coach\'s signs; with no user nothing is written', () => {
    const g = season();
    loop.runWeek(g.w, g.sys);
    const team = g.w.teams.filter((t) => turnover.levelOfTeam(g.w, t.id) === 'pro').sort((a, b) => a.id - b.id)[0]!.id;
    const senior = [...g.w.jobs.values()].filter((j) => j.teamId === team && j.positionId !== HEAD && j.holderPersonId !== null).sort((a, b) => b.rung - a.rung || a.id - b.id)[0]!;
    // With no user in the world nothing is recorded.
    for (let i = 0; i < 2; i++) { setConfidence(g.w, team, 40); loop.runWeek(g.w, g.sys); }
    expect(turnover.userSecurityOf(g.w).signs).toHaveLength(0);
    g.w.userPersonId = senior.holderPersonId;
    for (let i = 0; i < 10; i++) { setConfidence(g.w, team, 40); loop.runWeek(g.w, g.sys); }
    const signs = turnover.userSecurityOf(g.w).signs;
    expect(signs.length).toBeGreaterThan(0);
    expect(signs.every((x) => x.about === 'head_coach' && x.teamId === team)).toBe(true);
  });

  it('the record survives a save and replays the same', () => {
    const run = () => {
      const s = asHead();
      for (let i = 0; i < 6; i++) { setConfidence(s.w, s.team, 40); loop.runWeek(s.w, s.sys); }
      return s.w;
    };
    const a = run(), b = run();
    expect(turnover.userSecurityOf(a)).toEqual(turnover.userSecurityOf(b));
    const packed = loop.unpackWorld(loop.packWorld(a), { eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES] });
    expect(turnover.userSecurityOf(packed)).toEqual(turnover.userSecurityOf(a));
  });
  it('each season he finishes in a chair goes on his record against the public expectation (E5.1.2 rule 6)', () => {
    const s = asHead();
    const weeks = testSchedule.weeksInSeason(s.w);
    while (s.w.week < weeks && s.w.jobs.get(s.seat)!.holderPersonId === s.user) { setConfidence(s.w, s.team, 90); loop.runWeek(s.w, s.sys); }
    if (s.w.jobs.get(s.seat)!.holderPersonId !== s.user) return;
    const year = s.w.date.seasonYear;
    loop.runSeasonPoint(s.w, s.sys, { weeksInSeason: weeks });
    setConfidence(s.w, s.team, 90);
    loop.runWeek(s.w, s.sys);
    const seasons = turnover.userSecurityOf(s.w).seasons ?? [];
    expect(seasons).toHaveLength(1);
    expect(seasons[0]).toMatchObject({ season: year, teamId: s.team, headCoach: true });
    expect(seasons[0]!.games).toBeGreaterThan(0);
    expect(seasons[0]!.expectedWins).toBeGreaterThan(0);
    expect(seasons[0]!.expectedWins).toBeLessThan(seasons[0]!.games);
  });
});
