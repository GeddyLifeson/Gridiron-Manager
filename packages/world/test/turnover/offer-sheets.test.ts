// RFA offer sheets in the moves step (OS-01 to OS-03, C8.1.1 rule 4, CBA Art. 9 s.3): a tendered restricted
// player either stays at the matched terms or moves to the bidder, whose pick in the tender's round goes to his club.
import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);

function build(match: boolean) {
  const base = turnover.gmPolicy({});
  const tendered = new Map<number, number>(); // person -> prior club
  const policy: turnover.RosterPolicy = {
    ...base,
    keepTerms: (pc, teamId) => {
      const pro = pc.world.teams.filter((t) => turnover.levelOfTeam(pc.world, t.id) === 'pro').map((t) => t.id).sort((a, b) => a - b);
      if (teamId !== pro[0]) return [];
      const id = [...(pc.world.rosters.get(teamId) ?? [])].sort((a, b) => a - b)[0]!;
      tendered.set(id, teamId);
      return [{ personId: id, how: 'rfa_tender', apyCents: 100, years: 1, guaranteedYears: 0, compRound: 1 }];
    },
    offerSheet: (pc, rfa, bidders) => ({ newClubId: [...bidders].filter((b) => b !== rfa.priorClubId).sort((a, b) => a - b)[0]!, apyCents: 500, years: 3, guaranteedYears: 1 }),
    matchOffer: () => match,
  };
  const binding: turnover.TurnoverBinding = { content, rule, policy };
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
  return { w, sys, tendered };
}

function offseason(match: boolean) {
  const g = build(match);
  loop.runSeason(g.w, g.sys, testSchedule);
  const from = g.w.log.rows().length;
  loop.runWeek(g.w, g.sys);
  const rows = g.w.log.rows().slice(from);
  const [id, prior] = [...g.tendered.entries()].at(-1)!;
  return { ...g, rows, id, prior };
}

describe('RFA offer sheets (OS-01 to OS-03)', () => {
  it('a matched offer sheet keeps him at the offer terms, posted after the tender', () => {
    const o = offseason(true);
    const terms = o.rows.filter((e) => e.type === turnover.PLAYER_TERMS && e.subjects[0]!.id === o.id).map((e) => e.payload.kind);
    expect(terms).toEqual(['rfa_tender', 'offer_sheet_matched']);
    const matched = o.rows.find((e) => e.payload.kind === 'offer_sheet_matched')!;
    expect(matched.payload.team).toBe(o.prior);
    expect(matched.payload.termsApyCents).toBe(500);
  });

  it('an unmatched offer sheet moves him and the new club\'s first-round pick goes to his old club', () => {
    const o = offseason(false);
    const sheet = o.rows.find((e) => e.type === turnover.PLAYER_TERMS && e.payload.kind === 'offer_sheet')!;
    const newClub = sheet.payload.team as number;
    expect(newClub).not.toBe(o.prior);
    expect(o.w.rosters.get(o.prior) ?? []).not.toContain(o.id);
    expect(o.rows.some((e) => e.type === turnover.PLAYER_SIGNED && e.payload.kind === 'offer_sheet' && e.subjects[0]!.id === o.id)).toBe(true);
    const firsts = (team: number) => o.rows.filter((e) => e.type === turnover.PLAYER_DRAFTED && e.payload.team === team && e.payload.round === 1).length;
    expect(firsts(o.prior)).toBe(2);
    // Every club owns one first of its own; the old club holds two after the sheet. Draft trades (DT-01) can add
    // firsts it took by trade, a trade-up this draft or a future first from an earlier one: those are not counted.
    const m = offseason(true);
    const drafted = m.rows.filter((e) => e.type === turnover.PLAYER_DRAFTED && e.payload.team === o.prior && e.payload.round === 1);
    const year = drafted[0]?.when.date.seasonYear;
    const trades = m.w.log.rows().filter((e) => e.type === turnover.DRAFT_PICK_TRADED);
    const acquired = trades.filter((e) => e.when.date.seasonYear === year && e.payload.team === o.prior && e.payload.round === 1).length
      + trades.filter((e) => e.payload.withTeam === o.prior).flatMap((e) => String(e.payload.gave).split(',')).filter((pick) => pick.startsWith(`${year}-r1-`)).length;
    expect(drafted.length - acquired).toBe(1);
  });
});
