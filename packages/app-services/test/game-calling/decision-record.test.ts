// Head-coach-nuance game wiring: the analyst's fourth-down line in a staff-run game (job A), and the game's decision
// record with truth views feeding the relationship records at game end (job B). Teams and the world are PLACEHOLDERS.
import { describe, it, expect } from 'vitest';
import { DMATH, field, seedFromHex, streamSource, stream } from '@gm/engine-core';
import { flow, stats } from '@gm/engine-game';
import { calibration } from '@gm/headless';
import { staff } from '@gm/coach-ai';
import * as officiating from '@gm/officiating';
import { resolver } from '@gm/resolver-reference';
import { resolveRuleSet } from '@gm/rules-data';
import { ATTRIBUTE_IDS, NEUTRAL_ENVIRONMENT, type GameDeps, type GameInput, type ParamFile, type ParamTable, type Side, type SimTeam } from '@gm/schema';
import type { loop } from '@gm/world';
import {
  GameCallingSession, chartCallerStaff, placeholderStaffChart, placeholderStaffIds, type LineupFor, type SeatStaff, type SeatUnit, type WatchOptions,
} from '../../src/commands/game-calling/index.ts';
import { seatAdviserConfig } from '../../src/commands/game-calling/adviser.ts';
import { convertChance, leagueChances } from '../../src/commands/game-calling/chances.ts';
import { gameRecord, gameWitnesses } from '../../src/commands/game-calling/decision-record.ts';
import { recordGameJudgments, recordOf } from '../../src/relationships/index.ts';
import { appendGameLog, decisionLogOf, gameLogOf } from '../../src/play/decision-store.ts';
import { systemStateFromRows, systemStateRows } from '@gm/schema';
import { resolve, testConsoleConfig } from './fixtures.ts';

const PARAM_FILES: readonly ParamFile[] = [
  officiating.clock.PARAMS, officiating.series.PARAMS, officiating.scrimmage.PARAMS, officiating.fouls.PARAMS, officiating.crew.PARAMS,
  officiating.replay.PARAMS, officiating.kick.PARAMS, officiating.restart.PARAMS, officiating.overtime.PARAMS, resolver.PARAMS, flow.PARAMS, stats.PARAMS,
  calibration.PARAMS,
];
function paramTable(): ParamTable {
  const map = new Map<string, number>();
  for (const f of PARAM_FILES) for (const p of f.params) map.set(p.name, p.value);
  return { version: 'test', has: (k) => map.has(k), num: (k) => { const v = map.get(k); if (v === undefined) throw new Error(k); return v; } };
}

/** PLACEHOLDER teams: four units of eleven at one attribute value, no real or generated people. */
function team(side: Side): SimTeam {
  const units = ['offense', 'defense', 'kick', 'return'] as const;
  const players: SimTeam['players'][number][] = [];
  const depth: Record<string, number[]> = {};
  units.forEach((unit, u) => {
    depth[unit] = [];
    for (let i = 1; i <= 11; i++) {
      const playerId = (side + 1) * 1000 + u * 100 + i;
      const attributes: Record<string, number> = {};
      for (const a of ATTRIBUTE_IDS) attributes[a] = 50;
      players.push({
        playerId, position: unit, jersey: (u * 11 + i) % 100, heightIn: 74, weightLb: 220, ageYears: 25, attributes,
        tests: { fortyS: 4.6, tenSplitS: 1.6, threeConeS: null, shuttleS: null, verticalIn: null, broadIn: null, changeOfDirectionZ: 0 },
        gameDay: { freshness: 1, freshnessLongTerm: 1, conditioning: 50, playingHurt: [], knowledge: {}, snapsThisGame: 0, requiredAbsenceDowns: 0, ejected: false, unavailable: false },
      });
      depth[unit]!.push(playerId);
    }
  });
  return { teamId: side + 1, side, players, depth, teamDiscipline: { defCoverage: 1, postPlay: 1 } };
}

const SEED_HEX = '6d0c9a1f3b2e4c5d';
const RULES = resolveRuleSet('pro_2026');
const ID = placeholderStaffIds(1);

function setup() {
  const rules = resolveRuleSet('pro_2026');
  const params = paramTable();
  const geometry = field.fieldGeometry(rules);
  const input: GameInput = {
    gameId: 1, ruleSetId: 'pro_2026', gameType: 'regular', teams: [team(0), team(1)], crew: officiating.crew.neutralCrew(1),
    environment: NEUTRAL_ENVIRONMENT, seedHex: SEED_HEX, fidelityTier: 'B',
  };
  const roster = (s: Side) => calibration.depthRoster(input.teams[s].depth);
  const regulationPeriods = rules.num('clock.periods');
  const deps = (): GameDeps => ({
    rules, params, geometry, streams: streamSource(seedFromHex(SEED_HEX)), math: DMATH, resolver: resolver.REFERENCE_RESOLVER,
    officiating: officiating.facade.createOfficiating(),
    deciders: [
      calibration.createChartCaller({ side: 0, geometry, roster: roster(0), regulationPeriods }),
      calibration.createChartCaller({ side: 1, geometry, roster: roster(1), regulationPeriods }),
    ],
  });
  const lineup: LineupFor = (unit, personnel, detail) => roster(0)(unit, personnel, detail);
  const seat = (d: GameDeps): SeatStaff => {
    const adviser = seatAdviserConfig({ side: 0, deps: d, home: true, input });
    return {
      chart: placeholderStaffChart({ teamId: 1, level: 'pro', seed: seedFromHex(SEED_HEX) }),
      ...chartCallerStaff(d.deciders[0], lineup, adviser), adviser,
      draws: (scope) => stream(seedFromHex(SEED_HEX), 'coachAI', ['test', ...scope]),
    };
  };
  const session = (keep?: readonly SeatUnit[], watch?: WatchOptions, liveMs?: number) => {
    const d = deps();
    return new GameCallingSession({
      input, deps: d, userSide: 0, console: testConsoleConfig(), lineup, resolve, keyIntervalMs: 250, startMs: 0,
      ...(liveMs === undefined ? {} : { liveMs: () => liveMs }),
      staff: { seat: seat(d), ...(keep ? { keep } : {}), ...(watch ? { watch } : {}) },
    });
  };
  return { input, deps, session };
}


const OPTS = { worldDate: '2026-10-04', rung: 'head_coach', teamId: 1, coachId: ID.headCoach, segment: { gameVersion: 'test', seed: SEED_HEX, settings: null } };

describe('league chances (stand-in truth, facts/measured-rate.json)', () => {
  it('reads the fact rows it cites', () => {
    const c = leagueChances(RULES);
    expect(convertChance(1)).toBe(0.6847); // F-measured-rate-0490
    expect(convertChance(0.4)).toBe(0.6847); // inches count as 1
    expect(convertChance(2)).toBe(0.5591); // F-measured-rate-0491
    expect(convertChance(4.5)).toBe(0.4864); // 5 yd, F-measured-rate-0493
    expect(convertChance(10)).toBe(0.2841); // F-measured-rate-0495
    expect(convertChance(18)).toBe(0.1469); // F-measured-rate-0496
    expect(c.fieldGoal(10)).toBe(0.977); // 27-yard kick, F-measured-rate-0147
    expect(c.fieldGoal(30)).toBe(0.743); // 47-yard kick, F-measured-rate-0150
    expect(c.fieldGoal(50)).toBe(0); // 67 yd: past the stand-in's longest try
    expect(c.kickTry).toBe(0.951); // F-measured-rate-0162
    expect(c.twoPoint).toBe(0.475); // F-measured-rate-0164
    // Own 30: a 47.3 yd punt and a 6 yd return leave the opponent at his 29 (71 to go); short fields are pooched to the 12.
    expect(c.punt(70)).toBeCloseTo(100 - (70 - 47.3 + 6), 9);
    expect(c.punt(40)).toBe(88);
    expect(c.punt(25)).toBeNull();
    expect(c.missedFieldGoalSpot(20)).toBe(73);
    const college = leagueChances(resolveRuleSet('college_2026'));
    expect(college.fieldGoal(10)).toBeLessThan(c.fieldGoal(10));
    expect(college.missedFieldGoalSpot(20)).toBe(80);
  });
});

describe('the analyst\'s line and the decision record in a staff-run game', () => {
  const { session, input } = setup();
  const s = session([]);
  s.start();

  it('every last down of his side carries the analyst\'s line, signed, with the truth priced beside it', () => {
    expect(s.final).toBe(true);
    const notes = [...s.lastDownNotes.values()];
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) {
      expect(n.advice.analystId).toBe(ID.analyst);
      expect(n.advice.line).not.toBeNull();
      expect(n.advice.unleaned!.estimates!.length).toBeGreaterThanOrEqual(2);
      expect(n.truth!.options.map((o) => o.optionId)).toEqual(n.advice.unleaned!.estimates!.map((e) => e.optionId));
      expect(n.situation.down).toBe(RULES.num('series.downs'));
    }
  });

  it('the log holds a fourth-down record with model view, truth view and outcome for each, and the chain verifies', () => {
    const r = gameRecord(s, OPTS);
    const views = r.log.views();
    expect(views.length).toBe(r.calls.length);
    expect(views.length).toBeGreaterThan(0);
    for (const v of views) {
      expect(v.record.type).toBe('fourth_down');
      expect(v.record.attribution.creditedPersonId).toBe(ID.headCoach);
      expect(v.outcome).not.toBeNull();
    }
    const withTruth = r.calls.filter((c) => c.truth !== null);
    expect(withTruth.length).toBeGreaterThan(0);
    for (const c of withTruth) expect(r.log.truthFor(c.decisionId)).toEqual(c.truth);
    expect(new Set(r.calls.map((c) => c.result)).size).toBeGreaterThanOrEqual(1);
    // Same game, same record.
    expect(gameRecord(s, OPTS).log.headHash).toBe(r.log.headHash);
  });

  it('at game end every player and staff member on his side judges the calls into a record about the head coach', () => {
    const r = gameRecord(s, OPTS);
    const witnesses = gameWitnesses(input, 0, s.staffChart);
    expect(witnesses.length).toBe(input.teams[0].players.length + s.staffChart!.members.length);
    const world = { seed: seedFromHex(SEED_HEX), systemState: new Map() } as unknown as loop.LiveWorld;
    const date = { seasonYear: 2026, dayIndex: 276 };
    const applied = recordGameJudgments(world, { gameId: 1, coachId: ID.headCoach, season: 2026, date, calls: r.calls, witnesses });
    expect(applied).toBe(r.calls.filter((c) => c.truth !== null).length * witnesses.length);
    expect(recordOf(world, input.teams[0].players[0]!.playerId, ID.headCoach)).not.toBeNull();
    expect(recordOf(world, ID.analyst, ID.headCoach)).not.toBeNull();
  });

  it('the game log goes into the save (career.decisionLog), survives the save rows and replays to the same chain', () => {
    const r = gameRecord(s, OPTS);
    const w = { systemState: new Map<string, unknown>() } as unknown as loop.LiveWorld;
    expect(appendGameLog(w, 7, 2026, r.log)).toBe(true);
    expect(appendGameLog(w, 7, 2026, r.log)).toBe(false); // append-only: a stored game is not rewritten
    const restored = systemStateFromRows(systemStateRows(w.systemState));
    const w2 = { systemState: restored } as unknown as loop.LiveWorld;
    expect(decisionLogOf(w2).games.map((g) => g.gameId)).toEqual([7]);
    expect(gameLogOf(w2, 7)!.headHash).toBe(r.log.headHash);
    expect(gameLogOf(w2, 8)).toBeNull();
    // Size per game (MA-75 save target): printed for the PR; well under 64 KB.
    const bytes = systemStateRows(w.systemState).reduce((n, e) => n + JSON.stringify(e).length, 0);
    console.log(`[decision log] ${r.log.entries.length} entries, ${bytes} bytes encoded for one game`);
    expect(bytes).toBeLessThan(64 * 1024);
  });
});
