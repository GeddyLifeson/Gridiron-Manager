// Team screens over the career year (career-wiring audit item 7): roster moves from the league rosters (G-70) with the
// club's power arrangement and the coach's game-day list; the recruiting board over the world's recruiting state (T4)
// with acts queued on the desk for the next recruiting day.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { contracts as wc, generation, loop, season as seasons, turnover } from '@gm/world';
import { draft } from '@gm/league';
import { CareerYear, FreeAgentMarket, OffseasonDesk, seatGmPower, seatLiveDraftAct, seatLiveDraftView, seatMarketAct, seatMarketView } from '../../src/play/index.ts';
import { authorityFor } from '../../src/read-models/draft-room/authority.ts';
import { appWorldContent, type AppWorldContent } from '../../src/newgame/content.ts';
import { bindSystems } from '../../src/newgame/binding.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

const setupOf = () => generation.createSetup({
  seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
  eraProgression: false, firstSeasonYear: 2026,
});

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  return loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, eventTypes: turnover.TURNOVER_EVENT_TYPES });
}

/** The app's content cut to 8 pro clubs and 6 schools of one conference (the world tests' `trimmed`). */
function trimmedApp(): AppWorldContent {
  const app = appWorldContent();
  const c = app.content;
  const clubs = c.pro.league.clubs.slice(0, 8);
  const clubIds = new Set(clubs.map((x) => x.id));
  const conf = c.college.conferences[0]!;
  const schoolIds = new Set(conf.memberIds.slice(0, 6));
  return {
    ...app,
    content: {
      ...c,
      pro: { league: { ...c.pro.league, clubs }, stadiums: c.pro.stadiums.filter((s) => clubIds.has(s.clubId)), rivalries: c.pro.rivalries.filter((r) => clubIds.has(r.a) && clubIds.has(r.b)) },
      college: { ...c.college, conferences: [{ ...conf, memberIds: [...schoolIds] }], independents: [], schools: c.college.schools.filter((s) => schoolIds.has(s.id)), rivalries: c.college.rivalries.filter((r) => schoolIds.has(r.a) && schoolIds.has(r.b)) },
      collegeLevelsBySize: { full: ['college_top'], standard: ['college_top'], small: ['college_top'] },
    },
  };
}

const teamAt = (w: loop.LiveWorld, level: string): number => w.teams.find((t) => turnover.levelOfTeam(w, t.id) === level)!.id;

function windowYear() {
  const app = trimmedApp();
  const world = loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, eventTypes: turnover.TURNOVER_EVENT_TYPES });
  const pre = bindSystems(world, { games: doubleGames, recruiting: true, content: app });
  while (world.week < pre.schedule.weeksInSeason(world)) loop.runWeek(world, pre.systems);
  loop.runSeasonPoint(world, pre.systems);
  const seat = teamAt(world, 'pro');
  const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference', worldContent: app });
  return { world, seat, y };
}

describe('live draft and free agent market in the offseason window', () => {
  it('runs the draft pick by pick on the clock, and the world takes it as the draft', () => {
    const { world, seat, y } = windowYear();
    expect(y.offseasonOpen).toBe(true);
    const power = seatGmPower(world, seat, null, y.offseason.delegated);
    const c = { world, binding: y.turnoverBinding, power };
    const room = y.offseason.liveDraft(world, y.turnoverBinding, seat)!;
    expect(room).not.toBeNull();
    const chart = room.chart(c);
    expect(draft.chartProblems(chart)).toEqual([]);
    const decide = authorityFor(power, 'final_say_draft').authority === 'decide';
    let guard = 0;
    while (!room.complete && guard++ < 2000) {
      const r = room.run(c);
      if (room.complete) break;
      if (!r.awaitingUser) continue;
      const s = room.state;
      if (decide && s.onClock !== null) {
        // His pick: the top player on the consensus board left.
        const before = s.made.filter((m) => m !== null).length;
        expect(room.pick(c, s.available[0]!).ok).toBe(true);
        expect(room.state.made.filter((m) => m !== null).length).toBe(before + 1);
      } else {
        // The clock always runs: past its end the club's own man fills the slot.
        room.tick(draft.clockLimitSec(s.order[s.onClock ?? 0]?.round ?? 1, room.state.order.length ? turnover.ruleSetOf(y.turnoverBinding, 'pro', world.date.seasonYear) : turnover.ruleSetOf(y.turnoverBinding, 'pro', world.date.seasonYear)) + 1);
      }
    }
    expect(room.complete).toBe(true);
    const result = room.result();
    expect(result.length).toBe(room.state.order.length);
    // Every AI pick was made inside its clock (LD-04): only the user's slots can be late.
    expect(room.state.made.every((m) => m === null || !m.late || m.clubId === seat)).toBe(true);
    const boards = y.offseason.boards(world, seat, null)!;
    expect(boards.draftResult).toEqual(result);
    // Saved and restored mid-window.
    const back = OffseasonDesk.restore(JSON.parse(JSON.stringify(y.save().offseason)));
    expect(back.liveDraft(world, y.turnoverBinding, seat)!.result()).toEqual(result);
    y.delegateWeek();
    const drafted = world.log.rows().filter((e) => e.type === turnover.PLAYER_DRAFTED).map((e) => ({ overall: e.payload.overall, clubId: e.payload.team, personId: e.subjects[0]!.id }));
    const byOverall = new Map(drafted.map((d) => [d.overall, d]));
    for (const r of result) expect(byOverall.get(r.overall)).toEqual(r);
  }, 600_000);

  it('offers trades near the user pick and files an accepted proposal through the ledger', () => {
    const { world, seat, y } = windowYear();
    const power = { ...seatGmPower(world, seat, null, new Set()), holders: { final_say_draft: 'head_coach' as const, final_say_roster: 'head_coach' as const, final_say_contracts: 'head_coach' as const }, userIsHeadCoach: true };
    const c = { world, binding: y.turnoverBinding, power };
    const room = y.offseason.liveDraft(world, y.turnoverBinding, seat)!;
    room.run(c);
    const s = room.state;
    const mineIdx = s.order.findIndex((sel, i) => s.made[i] === null && draft.pickById(s.ledger, sel.pickId)!.ownerClubId === seat);
    const other = s.order.map((sel, i) => ({ sel, i })).filter(({ sel, i }) => i > mineIdx && s.made[i] === null && draft.pickById(s.ledger, sel.pickId)!.ownerClubId !== seat).at(-1)!.i;
    const otherClub = draft.pickById(s.ledger, s.order[other]!.pickId)!.ownerClubId;

    // His last pick for our next one: he gains value and takes it; the reverse he refuses.
    expect(room.propose(c, otherClub, [], [s.order[other]!.pickId])).toMatchObject({ ok: true, accepted: false, reason: 'value' });
    const gift = room.propose(c, otherClub, [s.order[mineIdx]!.pickId], [s.order[other]!.pickId]);
    expect(gift).toMatchObject({ ok: true, accepted: true });
    expect(draft.pickById(room.state.ledger, s.order[mineIdx]!.pickId)!.ownerClubId).toBe(otherClub);
    expect(draft.ledgerProblems(room.state.ledger)).toEqual([]);
    expect(room.pickOwners()[s.order[mineIdx]!.pickId]).toBe(otherClub);
    // Offers on the table name only picks their givers hold.
    for (const o of room.offers) for (const id of o.theyGive) expect(draft.pickById(room.state.ledger, id)!.ownerClubId).toBe(o.withClubId);
  }, 600_000);

  it('runs the market: rights, tenders and tags in the tag window, agent asks, counters and agreements', () => {
    const { world, seat, y } = windowYear();
    const c = { world, binding: y.turnoverBinding, contracts: y.contractsBinding, teamId: seat };
    const m = y.offseason.market;
    expect(m.phase(c)).toBe('tags');
    const own = m.ownExpiring(c);
    for (const o of own) {
      expect(['unrestricted', 'restricted', 'exclusive_rights', 'free']).toContain(o.cls);
      expect(o.ask.apyCents).toBeGreaterThan(0);
      if (o.cls === 'restricted') expect(Object.keys(o.tenders).length).toBe(5);
      if (o.cls === 'exclusive_rights') expect(Object.keys(o.tenders)).toEqual(['erfa']);
    }
    const ufa = own.find((o) => o.cls === 'unrestricted' && o.tags);
    if (ufa) {
      const t = m.tag(c, ufa.personId, 'franchise');
      expect(t.ok).toBe(true);
      // One tag per club per year.
      const second = own.find((o) => o.personId !== ufa.personId && o.tags);
      if (second) expect(m.tag(c, second.personId, 'transition').ok).toBe(false);
    }
    // Talking terms with another club's player before the window is recorded as early contact (C11.6.2).
    const market = m.players(c);
    expect(market.length).toBeGreaterThan(0);
    m.advance(c);
    expect(m.phase(c)).toBe('negotiating');
    // Tags are closed once the negotiating window opens.
    if (ufa) { m.release(c, ufa.personId); expect(m.tag(c, ufa.personId, 'franchise').ok).toBe(false); }
    const target = m.players(c).filter((p) => p.ask.apyCents <= m.capRoom(c)).sort((a, b) => a.ask.apyCents - b.ask.apyCents)[0];
    if (target) {
      const low = m.offer(c, target.personId, { ...target.ask, apyCents: Math.max(1, Math.round(target.ask.apyCents * 0.5)) });
      if (low.ok) expect(['counter', 'wait']).toContain(low.reply);
      const fair = m.offer(c, target.personId, target.ask);
      expect(fair).toMatchObject({ ok: true, reply: 'agree' });
    }
    m.advance(c);
    expect(m.phase(c)).toBe('open');
    const back = OffseasonDesk.restore(JSON.parse(JSON.stringify(y.save().offseason)));
    expect(back.market.save()).toEqual(m.save());
    // With the contracts field the world signs what he agreed, at his terms, when the moves run.
    const fa = y.offseason.boards(world, seat, null);
    const agreed = fa?.agreements ?? [];
    y.delegateWeek();
    for (const a of agreed) {
      expect(world.rosters.get(seat)).toContain(a.personId);
      const k = wc.contractsOf(world).active.find((x) => x.personId === a.personId && x.teamId === seat)!;
      expect(wc.salaryIn(k, world.date.seasonYear)).toBe(a.apyCents);
      expect(k.terms.years.length).toBe(a.years);
    }
    for (const k of fa?.keep ?? []) expect(world.rosters.get(seat)).toContain(k.personId);
  }, 600_000);

  it('OS-03: another club\'s offer sheet on a tendered player reaches the screen, takes a match or a let-go, and goes to the world', () => {
    const { world, seat, y } = windowYear();
    const own = y.offseason.market.ownExpiring({ world, binding: y.turnoverBinding, contracts: y.contractsBinding, teamId: seat });
    expect(own.length).toBeGreaterThan(0);
    const other = world.teams.find((t) => t.id !== seat && turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    // TEST DOUBLE: the other club always signs a sheet at 3 years and $2M (the bid rule itself is tested in the world).
    const binding: turnover.TurnoverBinding = { ...y.turnoverBinding, policy: { ...y.turnoverBinding.policy!, offerSheet: () => ({ newClubId: other, apyCents: 200_000_000, years: 3, guaranteedYears: 1 }) } };
    const c = { world, binding, contracts: y.contractsBinding, teamId: seat };
    const id = own[0]!.personId;
    const saved = y.offseason.market.save();
    const m = FreeAgentMarket.restore({ ...saved, season: world.date.seasonYear, phase: 'negotiating', kept: [{ personId: id, how: 'rfa_tender', apyCents: 100_000_000, years: 1, guaranteedYears: 0, compRound: 2 }] });
    expect(m.offerSheets(c)).toEqual([]);
    m.advance(c);
    const [s] = m.offerSheets(c);
    expect(s).toMatchObject({ matched: null, sheet: { personId: id, priorClubId: seat, compRound: 2, bid: { newClubId: other, apyCents: 200_000_000 } } });
    // Unanswered, the right of first refusal lapses: the world reads it as not matched.
    expect(m.boards(world.date.seasonYear).offerSheets).toEqual([{ ...s!.sheet, matched: false }]);
    expect(m.answerSheet(c, id + 100_000, true).ok).toBe(false);
    const room = m.capRoom(c);
    const r = m.answerSheet(c, id, true);
    if (200_000_000 <= room + 100_000_000) {
      expect(r.ok).toBe(true);
      expect(m.boards(world.date.seasonYear).offerSheets![0]!.matched).toBe(true);
      expect(m.capRoom(c)).toBe(room - 100_000_000);
    } else expect(r).toMatchObject({ ok: false, rule: 'C6.2.1' });
    expect(m.answerSheet(c, id, false).ok).toBe(true);
    expect(m.boards(world.date.seasonYear).offerSheets![0]!.matched).toBe(false);
    expect(FreeAgentMarket.restore(JSON.parse(JSON.stringify(m.save()))).save()).toEqual(m.save());
  }, 600_000);

  it('drives the market and the live room through the screens\' functions in league-year order (LV-01)', () => {
    const { world, seat, y } = windowYear();
    const a = { world, binding: y.turnoverBinding, teamId: seat, userPersonId: null, desk: y.offseason, contracts: y.contractsBinding };
    const fa = seatMarketView(a)!;
    expect(fa.phase).toBe('before_window');
    expect(fa.rosterLimit).toBeGreaterThan(0);
    expect(fa.market.length).toBeGreaterThan(0);
    // Before the league year opens no other club's pending player can be signed; the draft may not start.
    expect(fa.market.filter((r) => r.priorClubName !== '').every((r) => !r.canSign)).toBe(true);
    expect(seatLiveDraftView(a)).toBeNull();
    expect(seatLiveDraftAct(a, { kind: 'start' })).toMatchObject({ ok: false, rule: 'C4.2' });
    expect(seatMarketAct(a, { kind: 'advance' })).toMatchObject({ ok: true, phase: 'negotiating' });
    expect(seatMarketView(a)!.phase).toBe('negotiating_window');
    expect(seatMarketAct(a, { kind: 'advance' })).toMatchObject({ ok: true, phase: 'open' });
    expect(seatMarketView(a)!.mayExecute).toBe(true);
    // The league year is open: the draft starts in the room and runs to the user's first moment.
    expect(seatLiveDraftAct(a, { kind: 'start' })).toMatchObject({ ok: true });
    expect(seatLiveDraftAct(a, { kind: 'start' })).toMatchObject({ ok: false });
    let v = seatLiveDraftView(a)!;
    expect(v).not.toBeNull();
    expect(v.board.length).toBeGreaterThan(0);
    let guard = 0;
    while (!v.complete && guard++ < 2000) {
      const top = v.board.find((b) => b.taken === null)!.personId;
      // With final say he picks; without it his voice goes to the holder (M4.5.1), and the clock moves on.
      const r = !v.clock?.userOnClock ? seatLiveDraftAct(a, { kind: 'tick', seconds: v.clock?.limitSec ?? 600 })
        : v.authority.authority === 'decide' ? seatLiveDraftAct(a, { kind: 'pick', personId: top })
          : v.stance ? seatLiveDraftAct(a, { kind: 'tick', seconds: v.clock.limitSec }) : seatLiveDraftAct(a, { kind: 'voice', strength: 'recommend', personId: top, trade: false });
      expect(r.ok).toBe(true);
      v = seatLiveDraftView(a)!;
    }
    expect(v.complete).toBe(true);
    expect(y.offseason.boards(world, seat, null)!.draftResult!.length).toBe(v.picks.length);
  }, 600_000);

  it('world moves step honours a live draft result, traded picks, kept players and window agreements at their terms', () => {
    const app = trimmedApp();
    const world = loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, eventTypes: turnover.TURNOVER_EVENT_TYPES });
    const pre = bindSystems(world, { games: doubleGames, recruiting: true, content: app });
    while (world.week < pre.schedule.weeksInSeason(world)) loop.runWeek(world, pre.systems);
    loop.runSeasonPoint(world, pre.systems);
    const seat = teamAt(world, 'pro');
    let boards: turnover.UserBoards | null = null;
    const bound = bindSystems(world, { games: doubleGames, recruiting: true, content: app, rosterUser: () => boards });
    const dp = turnover.draftPreview(world, bound.binding, 'pro')!;
    // The user traded his first pick to the club picking first, and the live draft took two players out of pool order.
    const mine = dp.selections.find((x) => x.ownerClubId === seat)!;
    const firstClub = dp.selections[0]!.ownerClubId === seat ? dp.selections[1]!.ownerClubId : dp.selections[0]!.ownerClubId;
    const result = dp.selections.slice(0, 2).map((x, i) => ({ overall: x.overall, clubId: x.overall === mine.overall ? firstClub : x.ownerClubId, personId: dp.pool[dp.pool.length - 1 - i]! }));
    const pending = turnover.pendingFreeAgents(world, bound.binding).filter((p) => p.teamId === seat);
    const free = turnover.freeAgentPreview(world);
    const keepOne = pending[0];
    const sign = free[0];
    boards = {
      teamId: seat,
      draftResult: result,
      pickOwners: { [mine.pickId]: firstClub },
      ...(keepOne ? { keep: [{ personId: keepOne.personId, how: 'franchise' as const, apyCents: 2_500_000_000, years: 1, guaranteedYears: 1 }] } : {}),
      ...(sign !== undefined ? { agreements: [{ personId: sign, apyCents: 300_000_000, years: 3, guaranteedYears: 1 }] } : {}),
    };
    expect(turnover.draftPreview(world, bound.binding, 'pro')!.ledger.picks.find((p) => p.id === mine.pickId)!.ownerClubId).toBe(firstClub);
    loop.runWeek(world, bound.systems);
    const drafted = new Map(world.log.rows().filter((e) => e.type === turnover.PLAYER_DRAFTED).map((e) => [e.payload.overall, { clubId: e.payload.team, personId: e.subjects[0]!.id }]));
    for (const r of result) expect(drafted.get(r.overall)).toEqual({ clubId: r.clubId, personId: r.personId });
    const year = world.date.seasonYear;
    if (keepOne) {
      expect(world.rosters.get(seat)).toContain(keepOne.personId);
      const k = wc.contractsOf(world).active.find((x) => x.personId === keepOne.personId && x.teamId === seat)!;
      expect(wc.salaryIn(k, year)).toBe(2_500_000_000);
    }
    if (sign !== undefined) {
      expect(world.rosters.get(seat)).toContain(sign);
      const k = wc.contractsOf(world).active.find((x) => x.personId === sign && x.teamId === seat)!;
      expect(k.terms.years.map((y) => y.leagueYear)).toEqual([year, year + 1, year + 2]);
      expect(wc.salaryIn(k, year)).toBe(300_000_000);
    }
  }, 600_000);
});
