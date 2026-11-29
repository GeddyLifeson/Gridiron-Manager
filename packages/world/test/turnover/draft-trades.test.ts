// AI-to-AI pick trades in the draft (draft-trades.ts, DT-01 to DT-05): the rule on a hand-made board, the world's
// moves step trading picks and keeping traded future picks, and the count of trades per draft against the real
// target (F-dmkt-0002: 28 in 2024, Verified). `DRAFT_TRADES=1` prints the count over several drafts.
import { describe, expect, it } from 'vitest';
import { draft } from '@gm/league';
import type { RuleSet } from '@gm/schema';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);

function build(clubs: number) {
  const content = trimmed(clubs, 6);
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy({}) };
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
  }, 'test: not bound');
  return { w, sys, binding };
}

const tradesIn = (w: loop.LiveWorld, from: number) => w.log.rows().slice(from).filter((e) => e.type === turnover.DRAFT_PICK_TRADED);

/** A RuleSet over the pro rules file, for the league draft module. */
const rules: RuleSet = turnover.ruleSetOf({ content: trimmed(4, 6), rule }, 'pro', 2027);

describe('aiTradeUp on a hand-made board (DT-01 to DT-04)', () => {
  // Four clubs, seven rounds. Players 1..40 by public grade 100, 99, ...; club 1 (on the clock) grades its top
  // three alike; club 3 grades player 1 far above what its slot brings and player 1 would be gone before it.
  const clubs = [1, 2, 3, 4];
  const ledger = draft.createLedger(2027, clubs, rules);
  const order = draft.selectionOrder(clubs.map((c, i) => ({ pick: i + 1, teamId: c, tier: 0 })), new Map(clubs.map((c, i) => [c, i / 10])), ledger, rules);
  const pool = Array.from({ length: 40 }, (_, i) => i + 1);
  const pub = (id: number) => 100 - id;
  const grade = (club: number, id: number) => (club === 1 && id <= 3 ? 90 : club === 3 && id === 1 ? 120 : pub(id));
  const board: turnover.DraftTradeBoard = {
    rules, order, consensus: pool, chart: turnover.poolChart(pool.map(pub), order.length, 0.01),
    gradeOf: grade, boardOf: (c) => [...pool].sort((a, b) => grade(c, b) - grade(c, a) || a - b), exclude: new Set([4]),
  };
  const moment = { ledger, at: 0, used: () => false, taken: new Set<number>() };
  it('the club behind moves up into the slot, paying at least the chart price, and the seller gets the pick it gives', () => {
    const t = turnover.aiTradeUp(board, moment, 't1')!;
    expect(t).not.toBeNull();
    expect(t.clubs).toEqual([3, 1]);
    expect(t.secondGives).toEqual([order[0]!.pickId]);
    expect(t.firstGives[0]).toBe(order[2]!.pickId);
    expect(draft.tradePicks(ledger, t).ok).toBe(true);
  });
  it('no trade when the club on the clock is excluded (the user) or its top players are not alike', () => {
    expect(turnover.aiTradeUp({ ...board, exclude: new Set([1]) }, moment, 't2')).toBeNull();
    const spread = (c: number, id: number) => (c === 3 && id === 1 ? 120 : c === 1 ? 200 - 10 * id : pub(id));
    expect(turnover.aiTradeUp({ ...board, gradeOf: spread, boardOf: (c) => (c === 3 ? [1, ...pool.slice(1)] : pool) }, moment, 't3')).toBeNull();
  });
});

describe('AI draft trades in the world moves step (DT-01 to DT-05)', () => {
  it('trades picks among AI clubs, the selection goes to the new owner, and traded future picks are kept', () => {
    const g = build(32);
    loop.runSeason(g.w, g.sys, testSchedule);
    const pre = turnover.draftPreview(g.w, g.binding, 'pro')!;
    const from = g.w.log.rows().length;
    loop.runWeek(g.w, g.sys);
    const trades = tradesIn(g.w, from);
    const drafted = g.w.log.rows().slice(from).filter((e) => e.type === turnover.PLAYER_DRAFTED);
    if (process.env.DRAFT_TRADES) console.log(`trades ${trades.length}, round 1 ${trades.filter((t) => t.payload.round === 1).length}, with future picks ${trades.filter((t) => (t.payload.futurePicks as number) > 0).length}`);
    expect(trades.length).toBeGreaterThan(0);
    // Each trade's slot went to the club that moved up.
    for (const t of trades) {
      const pick = drafted.find((d) => d.payload.overall === t.payload.overall)!;
      expect(pick.payload.team).toBe(t.payload.team);
    }
    expect(drafted.length).toBe(pre.selections.length);
    // Future picks that moved are on the world record and the next draft's ledger honours them.
    const owners = turnover.tradedPicksOf(g.w).owners;
    for (const id of Object.keys(owners)) expect(Number(id.slice(0, 4))).toBeGreaterThan(g.w.date.seasonYear);
  });

  it('measures trades per draft against the real count (DRAFT_TRADES=1)', { timeout: 600_000 }, () => {
    if (!process.env.DRAFT_TRADES) return;
    const g = build(32);
    const seasons = Number(process.env.DRAFT_TRADES_SEASONS ?? 3);
    const counts: number[] = [];
    for (let s = 0; s < seasons; s++) {
      loop.runSeason(g.w, g.sys, testSchedule);
      const from = g.w.log.rows().length;
      loop.runWeek(g.w, g.sys);
      counts.push(tradesIn(g.w, from).length);
    }
    console.log(`trades per draft: ${counts.join(', ')} (target 28, F-dmkt-0002)`);
  });
});
