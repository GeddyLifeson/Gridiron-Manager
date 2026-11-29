// Team screens over the career year (career-wiring audit item 7): roster moves from the league rosters (G-70) with the
// club's power arrangement and the coach's game-day list; the recruiting board over the world's recruiting state (T4)
// with acts queued on the desk for the next recruiting day.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, recruiting as wrec, season as seasons, turnover } from '@gm/world';
import { recruiting as lrec } from '@gm/league';
import { CareerYear, OffseasonDesk, seatDraftRoomView, seatSigningsView, clubPower, seatPowerInput, seatRecruitingIntent, seatRecruitingView, seatRosterIntent, seatRosterMovesView, submittedList, recruitingRights, seatAssignArea, seatRecruitingAreasView } from '../../src/play/index.ts';
import { appWorldContent, type AppWorldContent } from '../../src/newgame/content.ts';
import { bindSystems } from '../../src/newgame/binding.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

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
  return loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, ...worldLogInput() });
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

describe('team screens over the career year', () => {
  it('builds the roster moves view, keeps the coach list, and draws the same power from the same world', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    expect(clubPower(world, seat)).toEqual(clubPower(world, seat));
    const args = { year: y, teamId: seat, level: 'pro' as const, userPersonId: null, ruleSetId: 'pro_2026' };
    const v = seatRosterMovesView(args);
    expect(v.clubId).toBe(seat);
    expect(v.players.length).toBe(world.rosters.get(seat)!.length);
    expect(v.active).not.toBeNull();
    // The staff draft is the working list until the coach changes it; a change is kept in the world for this game.
    const first = v.active!.actives[0]!;
    expect(seatRosterIntent(args, { kind: 'set_active', personId: first, active: false })).toEqual({ ok: true, kind: 'done' });
    expect(seatRosterMovesView(args).active!.actives).not.toContain(first);
    expect(seatRosterIntent(args, { kind: 'use_staff_list' }).ok).toBe(true);
    expect(seatRosterMovesView(args).active!.actives).toEqual(v.active!.actives);
    // Submitting: accepted (handed to the season) or refused with the rule and the fix, never silent.
    const r = seatRosterIntent(args, { kind: 'submit_list', confirmedGaps: v.active!.redGaps });
    if (r.ok) expect(submittedList(y, seat)?.actives).toEqual(v.active!.actives);
    else expect(r.rule.length).toBeGreaterThan(0);
    // A user who is not the head coach decides no roster move: each is a request (RM-03).
    const p = seatPowerInput(world, seat, false);
    expect(Object.values(p.clauses ?? {}).every((d) => d === 'joint')).toBe(true);
  }, 120_000);

  it('shows the recruiting board after the first recruiting day and queues the board acts', () => {
    const app = trimmedApp();
    const world = loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, ...worldLogInput() });
    const pre = bindSystems(world, { games: doubleGames, recruiting: true, content: app });
    while (world.week < pre.schedule.weeksInSeason(world)) loop.runWeek(world, pre.systems);
    loop.runSeasonPoint(world, pre.systems);
    const seat = teamAt(world, 'college');
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference', worldContent: app });
    const args = { year: y, teamId: seat, userPersonId: null };
    expect(seatRecruitingView(args, 'board')).toBeNull();
    expect(recruitingRights(world, seat, null).offer).toBe('do_it');
    for (let i = 0; i < 60 && y.recruiting.lastDay === null && y.delegateWeek(); i++) { /* to the first recruiting day */ }
    expect(y.recruiting.lastDay).not.toBeNull();
    const pool = seatRecruitingView(args, 'pool')!;
    expect(pool.teamId).toBe(seat);
    // The Area tab (RB-04): the world keeps the user's program planned; the head coach moves a piece at once.
    const areas = seatRecruitingAreasView(args)!;
    expect(areas.staff.length).toBeGreaterThan(1);
    expect(areas.assign).toBe('do_it');
    const from = areas.staff.find((s) => s.pieces.length > 0)!;
    const to = areas.staff.find((s) => s.staffId !== from.staffId)!;
    const piece = from.pieces[0]!.key;
    expect(seatAssignArea(args, to.staffId, [piece])).toMatchObject({ ok: true, kind: 'done' });
    expect(seatRecruitingAreasView(args)!.staff.find((s) => s.staffId === to.staffId)!.pieces.map((p) => p.key)).toContain(piece);
    // An assistant's move is a suggestion: it goes to the head coach's inbox and the AI head coach answers it on the
    // next recruiting day by the tie rule (RB-05): moved only when the piece is in the taker's home region.
    const taker = areas.staff.find((s) => s.staffId !== to.staffId && recruitingRights(world, seat, s.staffId).plan === 'suggest')!;
    const asst = { ...args, userPersonId: taker.staffId };
    expect(seatRecruitingAreasView(asst)!.assign).toBe('suggest');
    expect(seatAssignArea(asst, taker.staffId, [piece])).toMatchObject({ ok: true, kind: 'request' });
    expect(seatRecruitingAreasView(asst)!.requests).toMatchObject([{ pieces: [piece], answer: 'pending' }]);
    expect(seatRecruitingAreasView(asst)!.staff.find((s) => s.staffId === to.staffId)!.pieces.map((p) => p.key)).toContain(piece);
    const asked = y.recruiting.lastDay!.day;
    for (let i = 0; i < 20 && y.recruiting.areaRequests[0]!.answer === 'pending'; i++) y.delegateWeek();
    const answered = seatRecruitingAreasView(asst)!.requests[0]!;
    expect(answered.answeredDay!).toBeGreaterThan(asked);
    // Expected answer worked out here from the world's own records, not through the tie reader: his home region,
    // the regions of teams he played on and of staffs he served on (fact F-recruiting-area-0007).
    // Area pieces are states; a team's state is its place's reference location state (content locations).
    const raw = JSON.parse(readFileSync(join(ROOT, 'packages/football-content/data/world/reference-locations.json'), 'utf8')) as { locations: { id: string; state: string }[] };
    const regionOf = (teamId: number) => raw.locations.find((l) => l.id === world.places.find((p) => p.id === world.placeOfTeam.get(teamId))?.climateId)?.state;
    const tied = new Set<string>();
    const home = (world.people.get(taker.staffId) as { life?: { homeRegion?: string } } | undefined)?.life?.homeRegion;
    if (home && lrec.AREA_REGIONS.includes(home)) tied.add(home);
    for (const st of world.staffSeasons) if (st.headCoachId === taker.staffId || st.staffIds.includes(taker.staffId)) tied.add(regionOf(st.teamId) ?? '');
    for (const [k, roster] of world.rosterSeasons) if (roster.includes(taker.staffId)) tied.add(regionOf(Number(k.split(':')[1])) ?? '');
    const accepted = tied.has(lrec.parsePiece(piece).region);
    expect(answered).toMatchObject({ answer: accepted ? 'accepted' : 'declined', reason: accepted ? 'has_ties' : 'no_ties' });
    const holder = accepted ? taker.staffId : to.staffId;
    expect(wrec.recruitingOf(world).state.areas![seat]![holder]).toContain(piece);
    // A piece in the program's own state (held by another coach, or by no one yet): he served on this staff last season, so he coached there and the head coach agrees.
    const servedHere = world.staffSeasons.some((st) => st.teamId === seat && (st.headCoachId === taker.staffId || st.staffIds.includes(taker.staffId)));
    const homeState = regionOf(seat)!;
    const local = Object.entries(wrec.recruitingOf(world).state.areas![seat]!).filter(([sid]) => Number(sid) !== taker.staffId)
      .flatMap(([, ks]) => ks).find((k) => lrec.parsePiece(k).region === homeState) ?? (lrec.AREA_REGIONS.includes(homeState) ? homeState : undefined);
    if (servedHere && local !== undefined) {
      expect(seatAssignArea(asst, taker.staffId, [local])).toMatchObject({ ok: true, kind: 'request' });
      for (let i = 0; i < 20 && y.recruiting.areaRequests[1]!.answer === 'pending'; i++) y.delegateWeek();
      expect(seatRecruitingAreasView(asst)!.requests[0]).toMatchObject({ answer: 'accepted', reason: 'has_ties' });
      expect(seatRecruitingAreasView(asst)!.requests[0]!.ties).toContain('coached');
      expect(wrec.recruitingOf(world).state.areas![seat]![taker.staffId]).toContain(local);
    }
    console.log(`area inbox career case: first ${answered.answer}, local case ${servedHere && local !== undefined ? 'ran' : 'skipped'} (home state ${homeState})`);
    const r = wrec.recruitingOf(world);
    const open = Object.values(r.state.prospects).filter((p) => p.classYear === y.recruiting.lastDay!.classYear && r.state.status[p.personId]?.status === 'open');
    expect(open.length).toBeGreaterThan(0);
    const target = open[0]!.personId;
    expect(seatRecruitingIntent(args, { kind: 'film', prospectId: target, look: 'full_film' })).toBe(true);
    expect(seatRecruitingIntent(args, { kind: 'offer', prospectId: target, committable: false })).toBe(true);
    expect(y.recruiting.queued.map((a) => a.type)).toEqual(['look', 'offer']);
    for (let i = 0; i < 20 && y.recruiting.queued.length > 0; i++) y.delegateWeek();
    expect(lrec.gradeOf(wrec.recruitingOf(world).state, seat, target).looks.full_film).toBe(1);
    expect(seatRecruitingView(args, 'board')!.counts.offers).toBeGreaterThan(0);
  }, 600_000);

  it('opens the offseason window at week 0: the user\'s board feeds the draft through the club\'s power arrangement', () => {
    const app = trimmedApp();
    const world = loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, ...worldLogInput() });
    const pre = bindSystems(world, { games: doubleGames, recruiting: true, content: app });
    while (world.week < pre.schedule.weeksInSeason(world)) loop.runWeek(world, pre.systems);
    loop.runSeasonPoint(world, pre.systems);
    const seat = teamAt(world, 'pro');
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference', worldContent: app });
    expect(y.offseasonOpen).toBe(true);
    const args = { world, binding: y.turnoverBinding, teamId: seat, userPersonId: null, desk: y.offseason };
    const room = seatDraftRoomView(args)!;
    expect(room.clubId).toBe(seat);
    expect(room.board.length).toBeGreaterThan(0);
    expect(room.board.every((b) => b.grade.state === 'unwatched')).toBe(true); // MA-48: no grade without a look
    expect(seatSigningsView(args)!.season).toBe(world.date.seasonYear);
    // The authority on each field is the club's arrangement read for a head-coach user.
    const p = clubPower(world, seat);
    const draftSay = y.offseason.authority(world, seat, null, 'final_say_draft');
    expect(draftSay).toBe(p.finalSay.draft === 'head_coach' ? 'decide' : 'advise');
    // His board: the last prospects on the staff's board first.
    const mine = room.board.map((b) => b.personId).reverse().slice(0, 20);
    y.offseason.setList('draft', world.date.seasonYear, mine);
    const boards = y.offseason.boards(world, seat, null)!;
    expect(boards.draft!.order).toEqual(mine);
    expect(boards.draft!.mode).toBe(draftSay === 'decide' ? 'decide' : 'advise');
    expect(seatDraftRoomView(args)!.board.slice(0, 20).map((b) => b.personId)).toEqual(mine);
    // A delegated field is the personnel man's alone (L5.2.1): no list reaches the front office.
    if (draftSay === 'decide') {
      y.offseason.delegate('final_say_draft', true);
      expect(y.offseason.boards(world, seat, null)).toBeNull();
      y.offseason.delegate('final_say_draft', false);
    }
    // Saved and restored with the career year.
    const back = OffseasonDesk.restore(JSON.parse(JSON.stringify(y.save().offseason)));
    expect(back.list('draft', world.date.seasonYear)).toEqual(mine);
    // The first step runs the moves: the window closes and the draft is done.
    y.delegateWeek();
    expect(y.offseasonOpen).toBe(false);
    expect(seatDraftRoomView(args)).toBeNull();
    const ours = world.log.rows().filter((e) => e.type === turnover.PLAYER_DRAFTED && e.payload.team === seat).map((e) => e.subjects[0]!.id);
    expect(ours.length).toBeGreaterThan(0);
    if (draftSay === 'decide') expect(mine.includes(ours[0]!)).toBe(true);
  }, 300_000);
});
