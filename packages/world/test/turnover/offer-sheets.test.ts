// RFA offer sheets in the moves step (OS-01 to OS-03, C8.1.1 rule 4, CBA Art. 9 s.3): a tendered restricted
// player either stays at the matched terms or moves to the bidder, whose pick in the tender's round goes to his club.
import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);

function build(match: boolean, user: { matched: boolean } | null = null) {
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
    // OS-03: the user holds the first pro club, tendered his lowest-id player and answered the sheet shown to him.
    ...(user ? {
      keepTerms: () => [],
      userBoards: (world: loop.LiveWorld): turnover.UserBoards | null => {
        const pro = world.teams.filter((t) => turnover.levelOfTeam(world, t.id) === 'pro').map((t) => t.id).sort((a, b) => a - b);
        const id = [...(world.rosters.get(pro[0]!) ?? [])].sort((a, b) => a - b)[0]!;
        tendered.set(id, pro[0]!);
        return {
          teamId: pro[0]!, keep: [{ personId: id, how: 'rfa_tender', apyCents: 100, years: 1, guaranteedYears: 0, compRound: 1 }],
          offerSheets: [{ personId: id, priorClubId: pro[0]!, tenderCents: 100, compRound: 1, bid: { newClubId: pro[1]!, apyCents: 500, years: 3, guaranteedYears: 1 }, matched: user.matched }],
        };
      },
    } : {}),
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
  return { w, sys, tendered, binding };
}

function offseason(match: boolean, user: { matched: boolean } | null = null) {
  const g = build(match, user);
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

  it('OS-03: the preview shows the sheet another club would sign with the user\'s tendered player, and logs nothing', () => {
    const g = build(true);
    loop.runSeason(g.w, g.sys, testSchedule);
    const pro = g.w.teams.filter((t) => turnover.levelOfTeam(g.w, t.id) === 'pro').map((t) => t.id).sort((a, b) => a - b);
    const id = [...(g.w.rosters.get(pro[0]!) ?? [])].sort((a, b) => a - b)[0]!;
    const n = g.w.log.rows().length;
    const sheets = turnover.offerSheetPreview(g.w, g.binding, pro[0]!, [{ personId: id, priorClubId: pro[0]!, tenderCents: 100, compRound: 1 }]);
    expect(sheets).toEqual([{ personId: id, priorClubId: pro[0]!, tenderCents: 100, compRound: 1, bid: { newClubId: pro[1]!, apyCents: 500, years: 3, guaranteedYears: 1 } }]);
    expect(g.w.log.rows().length).toBe(n);
  });

  it('OS-03: the user\'s answer settles the sheet: matched he stays at its terms, let go he moves and the pick comes back', () => {
    // userBoards is read more than once in the step, so the settled player is read from the log.
    const kept = offseason(true, { matched: true });
    const keptId = kept.rows.find((e) => e.type === turnover.PLAYER_TERMS && e.payload.kind === 'offer_sheet_matched')!.subjects[0]!.id;
    expect(kept.rows.filter((e) => e.type === turnover.PLAYER_TERMS && e.subjects[0]!.id === keptId).map((e) => e.payload.kind)).toEqual(['rfa_tender', 'offer_sheet_matched']);
    const gone = offseason(true, { matched: false });
    const sheet = gone.rows.find((e) => e.type === turnover.PLAYER_TERMS && e.payload.kind === 'offer_sheet')!;
    expect(sheet.payload.team).not.toBe(gone.prior);
    expect(gone.w.rosters.get(gone.prior) ?? []).not.toContain(sheet.subjects[0]!.id);
    const firsts = (o: typeof gone) => o.rows.filter((e) => e.type === turnover.PLAYER_DRAFTED && e.payload.team === o.prior && e.payload.round === 1).length;
    expect(firsts(gone)).toBe(firsts(kept) + 1);
  });
});
