// The pro staff's draft circuit (gap audit 2026-11-29 item 4): pro days in the real window, private workouts and
// facility visits under the real rules, observed grades in the draft room, and the staff's board reaching the draft.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import {
  CareerYear, seatDraftRoomView, clubPower, openCircuit, circuitState, attendProDay, privateWorkout, facilityVisit, handInGrade, visitsUsed,
  staffDraftOrder, userCircuit, visitReport, FACILITY_VISITS, INTERVIEW_LINES, LINE_SAMPLES, PRO_DAY_FIRST_DAYS, PRO_DAY_LAST_DAYS, VISIT_DEADLINE_DAYS,
} from '../../src/play/index.ts';
import { staffOf } from '../../src/play/team-delegation.ts';
import { interview, PRESENTATION_SD } from '../../src/play/visit-interviews.ts';
import { appWorldContent, type AppWorldContent } from '../../src/newgame/content.ts';
import { bindSystems } from '../../src/newgame/binding.ts';
import { WORLD_EVENT_TYPES } from '../../src/newgame/event-types.ts';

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
  return loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, eventTypes: WORLD_EVENT_TYPES });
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

describe('the pro staff\'s draft circuit', () => {
  it('sends the staff to pro days, workouts and visits, and its grades reach the board and the draft', () => {
    const app = trimmedApp();
    const world = loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, eventTypes: WORLD_EVENT_TYPES });
    const pre = bindSystems(world, { games: doubleGames, recruiting: true, content: app });
    while (world.week < pre.schedule.weeksInSeason(world)) loop.runWeek(world, pre.systems);
    loop.runSeasonPoint(world, pre.systems);
    const seat = teamAt(world, 'pro');
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference', worldContent: app });
    expect(y.offseasonOpen).toBe(true);
    // The user is one of the club's position coaches.
    const coach = staffOf(world, seat, 'pro')!.seats.find((s) => s.holderPersonId !== null && s.positionGroup !== 'none' && (s.rung ?? 0) < 7)!;
    world.userPersonId = coach.holderPersonId;
    const me = coach.holderPersonId!;
    const st = openCircuit(y.circuitContext())!;
    expect(st.proDays.length).toBeGreaterThan(0);
    // F-draft-circuit-0004: every pro day falls in the real window.
    expect(st.proDays.every((d) => d.daysOut >= PRO_DAY_LAST_DAYS && d.daysOut <= PRO_DAY_FIRST_DAYS)).toBe(true);
    // DC-02: the other assistants were out on the circuit, one place a day each.
    const ai = st.trips.filter((t) => t.by !== me);
    expect(ai.length).toBeGreaterThan(0);
    for (const by of new Set(ai.map((t) => t.by))) {
      const days = ai.filter((t) => t.by === by).map((t) => t.daysOut);
      expect(new Set(days).size).toBe(days.length);
    }
    expect(openCircuit(y.circuitContext())).toBe(st); // opened once a year
    // TO-40: every other pro club's staff works the circuit too, so its look at a prospect it saw is tighter; the user's club is left to its own circuit.
    {
      const pool = turnover.draftPreview(world, y.turnoverBinding, 'pro')!.pool;
      const clubs = turnover.draftingClubs(world, y.turnoverBinding);
      const bare = turnover.gradeContext(world, turnover.rosteredSet(world));
      const withCircuit = turnover.gradeContext(world, turnover.rosteredSet(world), { prospects: pool, circuitTeams: clubs });
      const other = [...clubs].find((t) => t !== seat)!;
      const cal = turnover.circuitCalendar(world, world.date.seasonYear, pool);
      expect(cal.days.every((d) => d.daysOut >= PRO_DAY_LAST_DAYS && d.daysOut <= PRO_DAY_FIRST_DAYS)).toBe(true);
      const seen = turnover.clubCircuitLooks(world, other, cal);
      expect(seen.size).toBeGreaterThan(0);
      const pid = [...seen.keys()][0]!;
      expect(withCircuit.belief(other, pid).variance).toBeLessThan(bare.belief(other, pid).variance);
      expect(withCircuit.belief(seat, pid)).toEqual(bare.belief(seat, pid));
      expect(st.proDays.map((d) => d.daysOut).sort()).toEqual(cal.days.map((d) => d.daysOut).sort());
    }
    // The user's circuit: the pro day richest in his group's prospects.
    const view = userCircuit(y.circuitContext())!;
    const best = [...view.proDays].sort((a, b) => b.mine - a.mine)[0]!;
    expect(best.mine).toBeGreaterThan(0);
    expect(attendProDay(y.circuitContext(), best.id)).toBe('ok');
    const sameDay = view.proDays.find((d) => d.id !== best.id && d.daysOut === best.daysOut);
    if (sameDay) expect(attendProDay(y.circuitContext(), sameDay.id)).toBe('day_taken'); // DC-01
    const after = userCircuit(y.circuitContext())!;
    expect(after.seen.length).toBe(best.mine);
    expect(after.seen.every((s) => s.fortyS === null || (s.fortyS > 4 && s.fortyS < 6))).toBe(true); // measured, real units
    // Private workouts only after the last pro day, before the draft (DC-04).
    const prospect = after.seen[0]!.personId;
    expect(privateWorkout(y.circuitContext(), prospect, PRO_DAY_LAST_DAYS + 1)).toBe('out_of_window');
    expect(privateWorkout(y.circuitContext(), prospect, 3)).toBe('ok');
    // Facility visits: 30 at most (F-draft-circuit-0001), none after the deadline (F-draft-circuit-0003).
    const pool = turnover.draftPreview(world, y.turnoverBinding, 'pro')!.pool;
    expect(facilityVisit(y.circuitContext(), pool[0]!, VISIT_DEADLINE_DAYS - 1)).toBe('out_of_window');
    const free = Array.from({ length: PRO_DAY_FIRST_DAYS - VISIT_DEADLINE_DAYS + 1 }, (_, i) => VISIT_DEADLINE_DAYS + i).filter((d) => !userCircuit(y.circuitContext())!.busyDays.includes(d));
    // Interviews (M4.3.3): at most 3 known lines; the default asks board work, bad-play review and the incident.
    expect(facilityVisit(y.circuitContext(), pool[0]!, free[0]!, ['board', 'film_review', 'incident', 'work'])).toBe('bad_lines');
    expect(facilityVisit(y.circuitContext(), pool[0]!, free[0]!, ['whiteboard'])).toBe('bad_lines');
    expect(facilityVisit(y.circuitContext(), pool[0]!, free[0]!, ['install', 'work', 'team'])).toBe('ok');
    for (let i = 1; i < FACILITY_VISITS; i++) expect(facilityVisit(y.circuitContext(), pool[i]!, free[i]!)).toBe('ok');
    const rep0 = visitReport(y.circuitContext(), pool[0]!)!;
    expect(rep0.interviews[0]!.notes.length).toBe(6);
    expect(Object.keys(rep0.mental).sort()).toEqual(['assignment_discipline', 'processing_speed']); // facets stay words (X1)
    const rep1 = visitReport(y.circuitContext(), pool[1]!)!;
    expect(rep1.interviews[0]!.lines).toEqual(['board', 'film_review', 'incident']);
    expect(Object.keys(rep1.mental).sort()).toEqual(['composure', 'football_intelligence', 'play_recognition']);
    expect(userCircuit(y.circuitContext())!.visited.find((v) => v.personId === pool[0])!.notes).toEqual(rep0.interviews[0]!.notes);
    expect(new Set(INTERVIEW_LINES.flatMap((l) => LINE_SAMPLES[l].map((k) => k.id))).size).toBe(12);
    // D5.1.1 rule 5: prospects present themselves well on work habits; mental attributes are looked at without lean.
    let lift = 0, flat = 0;
    for (const id of pool) {
      const r = interview(world, pool, id, me, 20, ['work', 'board']);
      const p = world.people.get(id)!;
      lift += r.items.find((x) => x.id === 'work_habits')!.value - p.traitBlock.facets.work_habits!;
      flat += r.items.find((x) => x.id === 'football_intelligence')!.value - p.playing!.attributes.football_intelligence!;
    }
    expect(lift / pool.length).toBeGreaterThan(PRESENTATION_SD * 50 / 6 - 3);
    expect(lift / pool.length).toBeLessThan(PRESENTATION_SD * 50 / 6 + 3);
    expect(Math.abs(flat / pool.length)).toBeLessThan(3);
    expect(visitsUsed(circuitState(world)!)).toBe(FACILITY_VISITS);
    expect(facilityVisit(y.circuitContext(), pool[FACILITY_VISITS]!, free[FACILITY_VISITS]!)).toBe('visits_full');
    // Grades: only for prospects he watched, on the scale.
    const unseen = pool.find((id) => !after.seen.some((s) => s.personId === id) && !(circuitState(world)!.looks[String(id)] ?? []).some((l) => l.by === me))!;
    expect(handInGrade(y.circuitContext(), unseen, 7)).toBe('not_watched');
    expect(handInGrade(y.circuitContext(), prospect, 12)).toBe('bad_grade');
    const before = staffDraftOrder(world, seat).indexOf(prospect);
    expect(handInGrade(y.circuitContext(), prospect, 9.0)).toBe('ok');
    // His top grade moves the prospect up the staff's board (the mean of its graders), and the draft room shows observed grades (MA-48).
    const order = staffDraftOrder(world, seat);
    expect(order.indexOf(prospect)).toBeGreaterThanOrEqual(0);
    if (before >= 0) expect(order.indexOf(prospect)).toBeLessThanOrEqual(before);
    const room = seatDraftRoomView({ world, binding: y.turnoverBinding, teamId: seat, userPersonId: me, desk: y.offseason })!;
    const cell = room.board.find((b) => b.personId === prospect)!.grade;
    expect(cell.state).toBe('graded');
    expect(room.board.some((b) => b.grade.state === 'unwatched')).toBe(true);
    // The front office reads the staff's board by the club's draft arrangement (L5.2.1).
    const boards = y.offseason.boards(world, seat, me)!;
    const decide = clubPower(world, seat).finalSay.draft === 'head_coach';
    expect(boards.staffDraft!.order).toEqual(order);
    expect(boards.staffDraft!.mode).toBe(decide ? 'decide' : 'advise');
    // Saved with the world (plain data in its system state).
    expect(JSON.parse(JSON.stringify(circuitState(world)))).toEqual(circuitState(world));
    // The first step drafts: with the head coach holding the draft, the club's first pick is the staff's best left.
    y.delegateWeek();
    const ours = world.log.rows().filter((e) => e.type === turnover.PLAYER_DRAFTED && e.payload.team === seat).map((e) => e.subjects[0]!.id);
    expect(ours.length).toBeGreaterThan(0);
    if (decide) expect(order.includes(ours[0]!)).toBe(true);
  }, 300_000);
});
