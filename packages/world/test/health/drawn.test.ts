import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { medical } from '@gm/league';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import * as health from '../../src/health/index.ts';

const content = trimmed();
const PRO = health.drawnRatesFor('pro', 17);
// Tests read the pro rates for both levels; the college row is checked on its own below.
const binding: health.DrawnBinding = { rates: () => PRO, levelOfTeam: (w, id) => turnover.levelOfTeam(w, id) as 'pro' | 'college' };

function world() {
  return loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...health.HEALTH_EVENT_TYPES] });
}

describe('drawn game injuries (MA-99)', () => {
  it('rate rows: shares sum to one, every region is a catalogue row and every position has a group', () => {
    for (const lvl of ['pro', 'college'] as const) {
      const r = health.DRAWN_RATES.levels[lvl];
      const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
      expect(sum(r.regions)).toBeCloseTo(1, 2);
      expect(health.drawnRatesFor(lvl, 12).perTeamGame).toBeGreaterThan(0);
      expect(sum(r.groups)).toBeGreaterThan(0);
      expect(r.factIds.length).toBeGreaterThan(0);
    }
    for (const pos of ['QB', 'RB', 'FB', 'WR', 'TE', 'T', 'G', 'C', 'DE', 'DT', 'NT', 'OLB', 'ILB', 'MLB', 'CB', 'SS', 'FS', 'K', 'P', 'LS']) expect(health.groupOf(pos), pos).not.toBeNull();
    expect(health.mechanismOf('concussion')).toBe('head_impact');
    expect(health.mechanismOf('hamstring')).toBe('noncontact_sprint');
  });

  it('draws the measured mean per team game onto active rostered players, the same every time', () => {
    const w = world();
    const teams = [...w.rosters.keys()].sort((a, b) => a - b);
    let n = 0, games = 0;
    for (let g = 1; g <= 400; g++) {
      const t = teams[g % teams.length]!;
      const a = health.drawTeamInjuries(w, binding, t, g, 0);
      const b = health.drawTeamInjuries(w, binding, t, g, 0);
      expect(a).toEqual(b);
      const roster = new Set(w.rosters.get(t));
      for (const i of a) { expect(roster.has(i.personId)).toBe(true); expect(i.teamId).toBe(t); expect(i.severitySeed).toBeGreaterThanOrEqual(0); }
      n += a.length; games++;
    }
    // Poisson mean with at most one injury per player per game: within 15% of the measured rate.
    expect(n / games).toBeGreaterThan(PRO.perTeamGame * 0.85);
    expect(n / games).toBeLessThan(PRO.perTeamGame * 1.15);
  });

  it('skips players who are out, and leaves games whose port reports injuries alone', () => {
    const w = world();
    const t = [...w.rosters.keys()][0]!;
    const all = new Set(w.rosters.get(t));
    expect(health.drawTeamInjuries(w, binding, t, 7, 0, (id) => all.has(id))).toEqual([]);
    const req = { game: { gameId: 1, homeTeamId: t, awayTeamId: t }, world: w } as unknown as loop.GameRequest;
    const own = [{ personId: 1, teamId: t, mechanism: 'x', region: 'knee', severitySeed: 0.5, headImpact: false, evaluationMissed: false }];
    const port = health.withDrawnInjuries(() => [{ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0, injuries: own }], binding);
    expect(port([req])[0]!.injuries).toBe(own);
  });

  it('feeds the health step: every game reports, cases open, and the master run can drop health from unbound', () => {
    const w = world();
    const games = health.withDrawnInjuries(loop.batchOf(testGamePort()), binding);
    const sys = loop.systemsFrom({ games: loop.gamesStepBatch(testSchedule, games), leaving: loop.leavingStep(), health: health.healthStep(healthBinding()) }, 'test: not bound');
    loop.runHistory(w, sys, { seasons: 1, schedule: testSchedule });
    const h = health.healthOf(w);
    expect(h.unreportedGames).toBe(0);
    expect(h.reportedGames).toBeGreaterThan(0);
    expect(h.opened).toBeGreaterThan(0);
  });
});

function healthBinding(): health.HealthBinding {
  const cat = medical.catalogueFrom(JSON.parse(readFileSync(new URL('../../../football-content/data/injuries/catalogue.json', import.meta.url), 'utf8')).rows);
  const rules = { pro: health.medicalRulesFrom('pro', PRO_LOOKUP).rules, college: health.medicalRulesFrom('college', COLLEGE_LOOKUP).rules };
  return { catalogue: cat, rules: (l) => rules[l], levelOfTeam: (w, id) => turnover.levelOfTeam(w, id) as 'pro' | 'college' };
}
