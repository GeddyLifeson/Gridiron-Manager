// The camp stop (loop/preseason.ts): at week 0 of a season after the first, AI clubs sign and draft up to the
// offseason limit of 90 before the week's games, carry that roster through camp, and cut to the roster limit at
// the camp pass, still before the games.
import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

const content = trimmed();
const binding: turnover.TurnoverBinding = { content, rule: (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k) };

function build(camp: boolean) {
  const w = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: turnover.TURNOVER_EVENT_TYPES });
  const pro = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').length;
  const col = w.teams.length - pro;
  const sys = loop.systemsFrom({
    games: loop.gamesStep(testSchedule, testGamePort()), leaving: loop.leavingStep(),
    cohorts: loop.cohortStep({
      scale: () => ({ topCollegeTeams: col, draftedCount: pro * (PRO_LOOKUP(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: 0, retiredWouldBeCoaches: 0 }),
      names: NAMES, positionMix: content.levels.pro.rosterMix, homeRegion: () => 'region', kinds: ['recruit_class', 'college_walk_on', 'pro_entry_pool'],
    }),
    development: turnover.developmentStep(binding), moves: turnover.rosterMovesStep(binding),
    ...(camp ? { camp: turnover.rosterCampStep(binding) } : {}),
  }, 'test: not bound');
  return { w, sys };
}

const proTeams = (w: loop.LiveWorld) => w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro' && loop.isActive(w, t.id)).map((t) => t.id);
const sizes = (w: loop.LiveWorld) => proTeams(w).map((id) => loop.activeRoster(w, id).length);

describe('camp stop (M6, loop/preseason.ts)', () => {
  const limit = turnover.specOf(binding, build(false).w, proTeams(build(false).w)[0]!).rosterLimit;
  const offseason = PRO_LOOKUP(turnover.RULE_KEY.offseasonLimit)!;

  it('opens camp at up to the offseason limit before week 0 games, and cuts at the camp pass', () => {
    const { w, sys } = build(true);
    loop.runSeason(w, sys, testSchedule);
    expect(w.week).toBe(0);
    expect(loop.campStage(w)).toBeNull();
    const results = w.results.length;
    expect(loop.openCamp(w, sys)).toBe(true);
    expect(loop.campStage(w)).toBe('camp');
    expect(loop.openCamp(w, sys)).toBe(false); // once a season
    expect(w.results.length).toBe(results); // no games yet
    const camp = sizes(w);
    expect(Math.max(...camp)).toBeGreaterThan(limit);
    expect(Math.max(...camp)).toBeLessThanOrEqual(offseason);
    expect(turnover.draftPreview(w, binding, 'pro')).toBeNull(); // the draft is done
    expect(loop.closeCamp(w, sys)).toBe(true);
    expect(loop.campStage(w)).toBe('cut');
    for (const n of sizes(w)) expect(n).toBeLessThanOrEqual(limit);
    // The week's pass now plays the games with the cut rosters and does not run the offseason again.
    const signed = w.log.rows().filter((e) => e.type === 'player_drafted').length;
    loop.runWeek(w, sys);
    expect(w.week).toBe(1);
    expect(w.log.rows().filter((e) => e.type === 'player_drafted').length).toBe(signed);
    expect(w.results.length).toBeGreaterThan(results);
  });

  it('runWeek alone gives the same world as stopping at camp', () => {
    const a = build(true), b = build(true);
    loop.runSeason(a.w, a.sys, testSchedule);
    loop.runSeason(b.w, b.sys, testSchedule);
    loop.openCamp(a.w, a.sys);
    loop.closeCamp(a.w, a.sys);
    loop.runWeek(a.w, a.sys);
    loop.runWeek(b.w, b.sys);
    expect(loop.worldHash(a.w)).toBe(loop.worldHash(b.w));
  });

  it('without a camp step bound, the moves step still cuts in the offseason pass', () => {
    const { w, sys } = build(false);
    loop.runSeason(w, sys, testSchedule);
    expect(loop.openCamp(w, sys)).toBe(true);
    expect(loop.campStage(w)).toBe('cut');
    for (const n of sizes(w)) expect(n).toBeLessThanOrEqual(limit);
  });
});
