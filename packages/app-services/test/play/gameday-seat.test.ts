// The user's seat below head coach in a live game (G-79 wiring): the sheet from the club's job rows, the units the
// console keeps by role, the headset (own channel only; the head coach may pick), and live grading of booth work.
import { describe, it, expect } from 'vitest';
import type { GameEvent, JobRecord } from '@gm/schema';
import { resolveRuleSet } from '@gm/rules-data';
import { LiveSeat, fieldedDecision, withRepeat, shownLook, appendSeatGame, seatCareerReport, seatRecordsOf, seatSeasonLine, keepForRole, mayMoveUnits, seatDayOf, seatRoleOf, seatRulesOf, type SeatSessionLike } from '../../src/play/index.ts';
import { gameManagement } from '../../src/index.ts';

const TEAM = 7;
let nextId = 1;
function job(catalogueId: string, rung: number, side: JobRecord['side'], seat: JobRecord['gamedaySeat'], holder: number | null, callsPlays = false): JobRecord {
  return {
    id: nextId++, teamId: TEAM, catalogueId, positionId: `pos:${catalogueId}`, rung, side, positionGroup: 'none', dutyIds: [], callsPlays,
    recruitsOffCampus: false, gamedaySeat: seat, paid: 'salary', termLimitYears: null, reportsToJobId: null, holderPersonId: holder,
    namedDeputyPersonId: null, holderSince: null, vacantSince: null, holding: 'permanent',
  } as JobRecord;
}

function world(): { jobs: Map<number, JobRecord> } {
  nextId = 1;
  const rows = [
    job('job:college.head_coach_top', 8, 'whole_team', 'sideline', 100, false),
    job('job:college.coordinator.offense', 7, 'offense', 'booth', 101, true),
    job('job:college.coordinator.defense', 7, 'defense', 'sideline', 102, true),
    job('job:college.coordinator.special_teams', 7, 'special_teams', 'sideline', 103, true),
    job('job:college.quality_control.offense', 3, 'offense', 'booth', 104),
    job('job:college.quality_control.defense', 3, 'defense', 'booth', 105),
    job('job:college.position_coach.ol', 5, 'offense', 'sideline', 106),
    job('job:college.position_coach.wr', 5, 'offense', 'sideline', null),
    { ...job('job:college.coordinator.offense', 7, 'offense', 'booth', 999, true), teamId: 8 },
  ];
  return { jobs: new Map(rows.map((j) => [j.id, j])) };
}

const NO_CAP = { c2pAllowed: true };

describe('sheet from the live world', () => {
  it('gives every held seat one role and finds the user on it', () => {
    const w = world();
    expect(seatRoleOf(w, TEAM, 100)).toBe('head_coach');
    expect(seatRoleOf(w, TEAM, 101)).toBe('caller_offense');
    expect(seatRoleOf(w, TEAM, 104)).toBe('booth_coverage');
    expect(seatRoleOf(w, TEAM, 105)).toBe('booth_offense');
    expect(seatRoleOf(w, TEAM, 106)).toBe('position_bench');
    // Another club's coach and a person with no job have no line.
    expect(seatRoleOf(w, TEAM, 999)).toBeNull();
    expect(seatRoleOf(w, TEAM, 555)).toBeNull();
    const day = seatDayOf(w, TEAM, 104, NO_CAP)!;
    expect(day.sheet.map((r) => r.seatId)).toEqual([1, 2, 3, 4, 5, 6, 7]); // vacant seat 8 and team 8 left off
    expect(day.line.location).toBe('booth');
    expect(day.layout.panel).toBe('pick_lists');
    expect(day.layout.gameWaits).toBe(false);
  });

  it('caps headsets by the college rule and sends the rest by runner', () => {
    const college = seatRulesOf(resolveRuleSet('college_2026'));
    const pro = seatRulesOf(resolveRuleSet('pro_2026'));
    expect(college.headsetsMax).toBe(23);
    expect(pro.headsetsMax).toBeUndefined(); // 0 in the book = no cap
    const tight = seatDayOf(world(), TEAM, 106, { c2pAllowed: true, headsetsMax: 4 })!;
    const runners = tight.sheet.filter((r) => r.comm === 'hand_signal_runner').map((r) => r.role);
    expect(runners).toEqual(['booth_coverage', 'booth_offense', 'position_bench']);
    expect(tight.line.reportDelayS).toBeGreaterThan(0);
  });
});

describe('units on the console by role', () => {
  it('a coordinator keeps his unit, a lower seat keeps none, the head coach keeps the default', () => {
    expect(keepForRole('head_coach')).toBeUndefined();
    expect(keepForRole(null)).toBeUndefined();
    expect(keepForRole('caller_offense')).toEqual(['offense']);
    expect(keepForRole('caller_defense')).toEqual(['defense']);
    expect(keepForRole('special_teams_coordinator')).toEqual(['special_teams']);
    expect(keepForRole('booth_coverage')).toEqual([]);
    expect(keepForRole('position_bench')).toEqual([]);
    expect(mayMoveUnits('head_coach')).toBe(true);
    expect(mayMoveUnits('caller_offense')).toBe(false);
  });
});

// ---- a scripted session: the user's side is 0 ----
const offenseCall = (personnel: string) => ({ unit: 'offense', playContentId: 'inside_zone', contentHash: null, kind: 'run', personnelCode: personnel, players: [] });
const defenseCall = (coverage: string, rushers: number) => ({ unit: 'defense', callContentId: null, contentHash: null, packageId: null, frontId: 'over', coverageId: null, pressureId: null, coverageFamily: coverage, rushers, boxCount: 7, players: [] });
const decision = (side: 0 | 1, snapping: unknown, opposing: unknown, type: 'snapping_call' | 'opposing_call') =>
  ({ type: 'decision_made', decision: { requestId: 1, type, side, optionId: null, snappingCall: type === 'snapping_call' ? snapping : null, opposingCall: type === 'opposing_call' ? opposing : null, acceptedAtPlayClockTenths: 100, actor: { kind: 'staff', personId: 101 } } }) as unknown as GameEvent;
const play = (index: number, offense: 0 | 1, snapping: unknown, opposing: unknown) =>
  ({ type: 'play_resolved', record: { gameId: 1, index, situation: { offense }, calls: { snapping, opposing } } }) as unknown as GameEvent;

class Script implements SeatSessionLike {
  events: GameEvent[] = [];
  userSide = 0 as const;
  driver = { nowMs: 0 };
  final = false;
  at(s: number): this { this.driver.nowMs = s * 1000; return this; }
  push(...e: GameEvent[]): this { this.events.push(...e); return this; }
}

describe('live seat', () => {
  it('hears only its own channel; the staff calls arrive on it', () => {
    const day = seatDayOf(world(), TEAM, 106, NO_CAP)!; // OL coach: offense channel
    const seat = new LiveSeat(day, 1);
    const s = new Script().at(10).push(decision(0, offenseCall('11'), null, 'snapping_call'), decision(0, null, defenseCall('cover3', 4), 'opposing_call'), decision(1, offenseCall('12'), null, 'snapping_call'));
    seat.hear(s);
    const v = seat.view(10);
    expect(v.channel).toBe('offense');
    expect(v.canPickChannel).toBe(false);
    expect(v.line).toHaveLength(1);
    expect(v.line[0]!.text).toContain('inside_zone');
    expect(v.queued).toHaveLength(0); // the defensive call is on a channel he cannot hear
    expect(seat.apply({ type: 'seat.channel', channel: 'defense' }, 11)).toEqual({ ok: false, reason: 'not_listenable' });
    expect(seat.apply({ type: 'seat.report_look', playId: 0, phase: 'post', look: 'cover3' }, 11)).toEqual({ ok: false, reason: 'no_right' });
    // Nothing in the live view names the opponent's look (index rule 9).
    expect(JSON.stringify(v)).not.toMatch(/"(truth|played|probability|grade)"/);
  });

  it('grades booth looks against each play record and reports them after the game', () => {
    const day = seatDayOf(world(), TEAM, 104, NO_CAP)!; // offensive QC in the booth: names the coverage
    const seat = new LiveSeat(day, 1);
    const s = new Script();
    s.at(20).push(play(1, 0, offenseCall('11'), defenseCall('cover3', 4)));
    seat.hear(s);
    expect(seat.view(21).open?.ask).toBe('look');
    expect(seat.view(21).pad.map((p) => p.family)).toContain('cover3');
    expect(seat.apply({ type: 'seat.report_look', playId: 1, phase: 'post', look: 'cover3' }, 22)).toEqual({ ok: true });
    expect(seat.view(22).line.at(-1)?.text).toContain('cover3');
    s.at(60).push(play(2, 0, offenseCall('12'), defenseCall('cover1', 5)));
    seat.hear(s);
    seat.apply({ type: 'seat.report_look', playId: 2, phase: 'post', look: 'cover2' }, 61);
    // The opponent's ball: not his to watch.
    s.at(100).push(play(3, 1, offenseCall('21'), defenseCall('cover4', 4)));
    s.final = true;
    const r = seat.report(s);
    expect(r.events.map((e) => [e.playId, e.yours, e.film])).toEqual([[1, 'cover3', 'cover3'], [2, 'cover2', 'cover1']]);
    expect(r.events[0]!.seconds).toBe(2);
    expect(r.estimated).toBe(false);
    expect(seat.roleRecords.map((x) => x.grade)).toEqual([1, expect.any(Number)]);
    expect(seat.roleRecords[1]!.grade).toBeLessThan(1);
  });

  it('grades the personnel relay in time and leaves standing-rules games marked simulated', () => {
    const day = seatDayOf(world(), TEAM, 105, NO_CAP)!; // defensive QC: relays the opponent's personnel
    const seat = new LiveSeat(day, 1);
    const s = new Script();
    s.at(30).push(play(1, 1, offenseCall('11'), defenseCall('cover3', 4)));
    seat.hear(s);
    seat.apply({ type: 'seat.relay', playId: 1, personnel: '11' }, 33);
    seat.apply({ type: 'seat.standing_rules', on: true }, 34);
    s.at(70).push(play(2, 1, offenseCall('12'), defenseCall('cover3', 4)));
    seat.hear(s);
    s.final = true;
    const r = seat.report(s);
    expect(r.events.map((e) => [e.yours, e.film, e.estimated])).toEqual([['11', '11', true], [null, '12', true]]);
    expect(seat.roleRecords[0]!.grade).toBe(1);
  });
});

const GEO = { goalLineWestX: 10, goalLineEastX: 110 } as unknown as NonNullable<SeatSessionLike['geometry']>;
const playAt = (index: number, offense: 0 | 1, down: number, distanceYd: number, ballX: number, snapping: unknown, opposing: unknown, extra: Record<string, unknown> = {}) =>
  ({ type: 'play_resolved', record: { gameId: 1, index, situation: { offense, down, distanceYd, ballX, attackDir: 1 }, calls: { snapping, opposing }, ...extra } }) as unknown as GameEvent;

describe('charting and the shown shell', () => {
  it('grades the charter\'s row against the film at the next snap; an empty row scores nothing', () => {
    const w = world();
    const ga = job('job:college.graduate_assistant.offense', 2, 'offense', 'booth', 107);
    w.jobs.set(ga.id, ga);
    const seat = new LiveSeat(seatDayOf(w, TEAM, 107, NO_CAP)!, 1);
    expect(seat.role).toBe('charter');
    const s = Object.assign(new Script(), { geometry: GEO });
    // Opponent's offense, 3rd and 8 on its own 25: 11 personnel, play action.
    s.at(20).push(playAt(1, 1, 3, 8, 35, { ...offenseCall('11'), kind: 'play_action' }, defenseCall('cover3', 4)));
    seat.hear(s);
    const v = seat.view(21);
    expect(v.chart?.playId).toBe(1);
    expect(Object.keys(v.chart!.fields)).toEqual(['down', 'distance', 'zone', 'personnel', 'call']);
    expect(JSON.stringify(v.chart)).not.toContain('play_action"}'); // the pad lists choices, not the answer
    for (const [f, x] of [['down', '3'], ['distance', 'long'], ['zone', 'own_territory'], ['personnel', '11'], ['call', 'run']] as const)
      expect(seat.apply({ type: 'seat.chart_row', playId: 1, row: { [f]: x } }, 25)).toEqual({ ok: true });
    expect(seat.view(26).chart?.filled.call).toBe('run');
    // Next snap: our offense against their cover 1. He charts nothing.
    s.at(60).push(playAt(2, 0, 1, 10, 50, offenseCall('12'), defenseCall('cover1', 5)));
    seat.hear(s);
    s.final = true;
    const recs = seat.finish(s).filter((r) => r.kind === 'chart');
    expect(recs.map((r) => r.playId)).toEqual([1, 2]);
    expect(recs[0]!.grade).toBe(0.8); // four of five fields right
    expect(recs[0]!.truth).toBe('3 long own_territory 11 play_action');
    expect(recs[1]!.grade).toBe(0);
    expect(recs[1]!.entry).toBeNull();
  });

  it('grades a pre-snap coverage report against the shown shell when the record has one', () => {
    expect(shownLook('two_high', 'cover3', 'cover2')).toBe('cover2'); // showed two-high, rotated to cover 3
    expect(shownLook('two_high', 'cover3', 'cover1')).toBe('cover2');
    expect(shownLook(undefined, 'cover3', 'cover2')).toBe('cover3');
    const seat = new LiveSeat(seatDayOf(world(), TEAM, 104, NO_CAP)!, 1);
    const s = new Script();
    seat.apply({ type: 'seat.report_look', playId: 1, phase: 'pre', look: 'cover2' }, 18);
    s.at(20).push(playAt(1, 0, 1, 10, 40, offenseCall('11'), defenseCall('cover3', 4), { shownShell: 'two_high' }));
    seat.hear(s);
    const pre = seat.roleRecords.find((r) => r.kind === 'booth')!;
    expect(pre.truth).toBe('cover2');
    expect(pre.grade).toBe(1); // the disguise fooled the quarterback, not the booth's pre-snap read
  });
});

describe('report cards from game to game', () => {
  /** One booth game: the QC names cover3 right on each of `plays` snaps. */
  function boothGame(gameId: number, plays: number): LiveSeat {
    const seat = new LiveSeat(seatDayOf(world(), TEAM, 104, NO_CAP)!, gameId);
    const s = new Script();
    for (let i = 1; i <= plays; i++) {
      s.at(i * 40).push(play(i, 0, offenseCall('11'), defenseCall('cover3', 4)));
      seat.hear(s);
      seat.apply({ type: 'seat.report_look', playId: i, phase: 'post', look: 'cover3' }, i * 40 + 2);
    }
    s.final = true;
    seat.finish(s);
    return seat;
  }

  it('keeps each finished game once in the career and shows the season line from the third game', () => {
    const w = { systemState: new Map<string, unknown>() } as unknown as Parameters<typeof appendSeatGame>[0];
    const role = 'booth_coverage' as const;
    const g1 = boothGame(1, 4);
    expect(g1.role).toBe(role);
    expect(appendSeatGame(w, { gameId: 1, seasonYear: 2027, role, records: g1.roleRecords })).toBe(true);
    expect(appendSeatGame(w, { gameId: 1, seasonYear: 2027, role, records: g1.roleRecords })).toBe(false); // stored once
    expect(seatSeasonLine(w, 2027, role)).toBeNull(); // one game: not enough yet (S5.5.1)
    appendSeatGame(w, { gameId: 2, seasonYear: 2027, role, records: boothGame(2, 4).roleRecords });
    // The open third game counts before it is stored.
    const line = seatSeasonLine(w, 2027, role, boothGame(3, 4).roleRecords);
    expect(line?.games).toBe(3);
    expect(line?.accuracyPct).toBe(100);
    expect(seatSeasonLine(w, 2028, role)).toBeNull();
    expect(seatRecordsOf(w).games.map((g) => g.gameId)).toEqual([1, 2]);
    expect(seatCareerReport(w, role)?.games).toBe(2);
    // Size note in seat-records.ts: one record encodes to about 250 bytes.
    expect(JSON.stringify(g1.roleRecords[0]).length).toBeLessThan(300);
  });

  it('leaves simulated games out of the certified report', () => {
    const w = { systemState: new Map<string, unknown>() } as unknown as Parameters<typeof appendSeatGame>[0];
    const role = 'booth_coverage' as const;
    const sim = boothGame(9, 2).roleRecords.map((r) => ({ ...r, simulated: true, grade: 0 }));
    appendSeatGame(w, { gameId: 8, seasonYear: 2027, role, records: boothGame(8, 2).roleRecords });
    appendSeatGame(w, { gameId: 9, seasonYear: 2027, role, records: sim });
    expect(seatCareerReport(w, role)?.estimated).toBe(true);
    expect(seatCareerReport(w, role, true)?.games).toBe(1);
    expect(seatCareerReport(w, role, true)?.accuracyPct).toBe(100);
  });
});

describe('one headset model', () => {
  it('game management uses career seats channels', () => {
    expect(gameManagement.CHANNELS).toEqual(['offense', 'defense', 'special_teams', 'analyst', 'head_coach']);
  });
});

describe('game-management advice live', () => {
  const analystWorld = () => {
    const w = world();
    const a = { ...job('job:college.analyst', 4, 'whole_team', 'booth', 110), id: 50 };
    w.jobs.set(a.id, a);
    return w;
  };
  const note = (requestId: number, best: string | null) => ({ requestId, situation: { down: 4 } as never, truth: best === null ? null : { best } });
  const rules = { num: (k: string) => (k === 'clock.play_clock_s' ? 40 : 0), keys: () => ['clock.play_clock_s'] };
  const made = (requestId: number, call: unknown) =>
    ({ type: 'decision_made', decision: { requestId, type: 'snapping_call', side: 0, optionId: null, snappingCall: call, opposingCall: null, acceptedAtPlayClockTenths: 100, actor: { kind: 'staff', personId: 100 } } }) as unknown as GameEvent;
  const drive = (result: string) => ({ type: 'drive_ended', drive: { side: 0, result } }) as unknown as GameEvent;

  class AdviceScript extends Script {
    lastDownNotes = new Map<number, ReturnType<typeof note>>();
    rules = rules;
  }

  it('opens a card for each last down, grades the confirmed choice against the true best, and fills worked out from the game', () => {
    const day = seatDayOf(analystWorld(), TEAM, 110, NO_CAP)!;
    expect(day.line.role).toBe('game_management');
    const seat = new LiveSeat(day, 1, { headCoach: { analyticsTrust: 1, userTrust: 1 } });
    const s = new AdviceScript().at(100);
    s.lastDownNotes.set(7, note(7, 'go'));
    seat.hear(s);
    const v = seat.view(100);
    expect(v.decision).toEqual({ momentId: 7, kind: 'fourth_down', options: ['go', 'punt', 'field_goal'], secondsLeft: 32, sent: null });
    expect(JSON.stringify(v)).not.toContain('"best"');
    expect(seat.apply({ type: 'seat.advise', momentId: 7, choice: 'go', reason: 'short' }, 110)).toEqual({ ok: true });
    expect(seat.view(110).decision?.sent).toBe('go');
    // The head coach goes for it and the drive ends in a touchdown.
    s.push(made(7, offenseCall('11')), drive('touchdown'));
    s.at(140);
    seat.hear(s);
    expect(seat.view(140).decision).toBeNull(); // timer ran out: card closed and graded
    const r = seat.roleRecords.find((x) => x.kind === 'advice')!;
    expect([r.entry, r.truth, r.grade, r.seconds, r.timeAvailableS, r.workedOut]).toEqual(['go', 'go', 1, 10, 32, true]);
    expect(seat.followed.get(7)).toBe(true); // full trust: always follows
  });

  it('a late or missing confirmation is not delivered; a different call leaves worked out unknown', () => {
    const seat = new LiveSeat(seatDayOf(analystWorld(), TEAM, 110, NO_CAP)!, 1);
    const s = new AdviceScript().at(0);
    s.lastDownNotes.set(3, note(3, 'punt'));
    seat.hear(s);
    seat.apply({ type: 'seat.advise', momentId: 3, choice: 'punt', reason: '' }, 40); // after the 32 s timer
    s.lastDownNotes.set(9, note(9, 'go'));
    s.at(50);
    seat.hear(s);
    seat.apply({ type: 'seat.advise', momentId: 9, choice: 'field_goal', reason: '' }, 55);
    s.push(made(9, offenseCall('11')), drive('downs'));
    s.final = true;
    seat.finish(s);
    const adv = seat.roleRecords.filter((x) => x.kind === 'advice');
    expect(adv.map((x) => [x.playId, x.entry, x.grade, x.workedOut])).toEqual([[3, null, 0, null], [9, 'field_goal', 0, null]]);
    expect(seat.followed.size).toBe(0); // no head coach profile given: not drawn
  });

  it('a seat without the advise right never opens a card', () => {
    const seat = new LiveSeat(seatDayOf(analystWorld(), TEAM, 104, NO_CAP)!, 1);
    const s = new AdviceScript().at(0);
    s.lastDownNotes.set(1, note(1, 'go'));
    seat.hear(s);
    expect(seat.view(0).decision).toBeNull();
  });
});

describe('substitutions live', () => {
  const callWith = (personnel: string, players: [number, string][]) => ({ ...offenseCall(personnel), players: players.map(([playerId, role]) => ({ playerId, role })) });
  const olWorld = () => { const w = world(); const ol = w.jobs.get(7)!; w.jobs.set(7, { ...ol, positionGroup: 'OL' }); return w; };
  const wrWorld = () => { const w = world(); const wr = w.jobs.get(8)!; w.jobs.set(8, { ...wr, positionGroup: 'WR', holderPersonId: 120 }); return w; };
  const madeReq = (requestId: number, call: unknown) =>
    ({ type: 'decision_made', decision: { requestId, type: 'snapping_call', side: 0, optionId: null, snappingCall: call, opposingCall: null, acceptedAtPlayClockTenths: 100, actor: { kind: 'staff', personId: 101 } } }) as unknown as GameEvent;
  const eleven = (wrs: number[]): [number, string][] => [[1, 'LT'], [2, 'LG'], [3, 'C'], [4, 'RG'], [5, 'RT'], [10, 'Q'], [20, 'R'], [30, 'Y'], ...wrs.map((p, i) => [p, ['X', 'Z', 'H'][i]!] as [number, string])];

  it('maps role labels onto the coach\'s group, opens a task only when his group changes, and grades it in the window', () => {
    const day = seatDayOf(wrWorld(), TEAM, 120, NO_CAP)!;
    expect(day.line.role).toBe('position_bench');
    expect(day.group).toBe('WR');
    // H is a receiver by label; the host knows 31 is a tight end and 21 a back.
    const seat = new LiveSeat(day, 1, { groupOf: (p) => (p === 31 ? 'TE' : p === 21 || p === 22 ? 'RB' : undefined) });
    const s = new Script().at(0).push(madeReq(1, callWith('11', eleven([80, 81, 82]))));
    seat.hear(s);
    // First call of the game: his group goes from nobody to three receivers.
    expect(seat.view(0).sub).toMatchObject({ callId: 1, personnel: '11', onField: [], group: [80, 81, 82], sent: false });
    seat.apply({ type: 'seat.substitute', sendIn: [80, 81, 82], takeOut: [] }, 2);
    s.at(10).push(madeReq(2, callWith('11', eleven([80, 81, 82]))));
    seat.hear(s); // same eleven: no task
    expect(seat.view(10).sub).toBeNull();
    // 12 personnel: one receiver comes off for a second tight end; he takes the wrong man off.
    const twelve: [number, string][] = [...eleven([80, 81]), [31, 'H']];
    s.at(20).push(madeReq(3, callWith('12', twelve)));
    seat.hear(s);
    expect(seat.view(20).sub?.onField).toEqual([80, 81, 82]);
    seat.apply({ type: 'seat.substitute', sendIn: [], takeOut: [80] }, 22);
    // 21 personnel and he says nothing: late, so two receivers stay on and the side has 12.
    s.at(40).push(madeReq(4, callWith('21', [...eleven([80]), [21, 'H'], [22, 'Z']])));
    s.final = true;
    seat.finish(s);
    const subs = seat.roleRecords.filter((r) => r.kind === 'substitution');
    expect(subs.map((r) => [r.playId, r.grade, r.error, r.truth])).toEqual([[1, 1, null, '80,81,82'], [3, 0, 'wrong', '80,81'], [4, 0, 'late', '80']]);
    expect(seat.subResults.map((r) => [r.consequence, r.count])).toEqual([['none', 11], ['wrong_player', 11], [expect.stringMatching(/^(foul_too_many|timeout_burned)$/), 12]]);
    expect(JSON.stringify(seat.view(40))).not.toMatch(/"(required|truth)"/);
  });

  it('a seat of the other side or without the right gets no substitution task', () => {
    const ol = new LiveSeat(seatDayOf(olWorld(), TEAM, 106, NO_CAP)!, 1);
    const s = new Script().at(0).push(decision(0, null, defenseCall('cover3', 4), 'opposing_call'));
    ol.hear(s);
    expect(ol.view(0).sub).toBeNull();
    const booth = new LiveSeat(seatDayOf(olWorld(), TEAM, 104, NO_CAP)!, 1);
    booth.hear(new Script().at(0).push(madeReq(1, callWith('11', eleven([80, 81, 82])))));
    expect(booth.view(0).sub).toBeNull();
  });
});

describe('corrections between series live', () => {
  const olWorld = () => { const w = world(); const ol = w.jobs.get(7)!; w.jobs.set(7, { ...ol, positionGroup: 'OL' }); return w; };
  const line = [[1, 'LT'], [2, 'LG'], [3, 'C'], [4, 'RG'], [5, 'RT'], [10, 'Q'], [80, 'X']].map(([playerId, role]) => ({ playerId, role }));
  const off = { ...offenseCall('11'), players: line };
  const truthPlay = (index: number, events: unknown[]) =>
    ({ type: 'play_resolved', record: { gameId: 1, index, situation: { offense: 0 }, calls: { snapping: off, opposing: defenseCall('cover3', 4) }, truth: { events } } }) as unknown as GameEvent;
  const driveEnd = { type: 'drive_ended', drive: { side: 0, result: 'punt' } } as unknown as GameEvent;
  const outAgain = (requestId: number) =>
    ({ type: 'decision_made', decision: { requestId, type: 'snapping_call', side: 0, optionId: null, snappingCall: off, opposingCall: null, acceptedAtPlayClockTenths: 100, actor: { kind: 'staff', personId: 101 } } }) as unknown as GameEvent;

  it('lists the series\' true causes with decoys, grades corrections given in the window, and checks the failure did not come back', () => {
    const seat = new LiveSeat(seatDayOf(olWorld(), TEAM, 106, NO_CAP)!, 1);
    const s = new Script().at(0).push(
      truthPlay(1, [{ type: 'contest', contest: 'pass_block', winnerId: 90, loserId: 1 }, { type: 'contest', contest: 'run_block', winnerId: 91, loserId: 80 }]),
      truthPlay(2, [{ type: 'mental_error', playerId: 3, cause: 'communication', form: 'wrong_slide' }]),
      truthPlay(3, [{ type: 'contest', contest: 'pass_block', winnerId: 92, loserId: 4 }]),
    );
    seat.hear(s);
    expect(seat.view(0).corrections).toEqual([]); // still on the field
    s.at(10).push(driveEnd);
    seat.hear(s);
    const v = seat.view(10);
    // Three real causes in his group (the receiver's loss is not his), and two decoys each as far as the catalogue
    // allows (F-seat-0001); no cause ids in the live view.
    expect(v.corrections.length).toBeGreaterThan(6);
    expect(v.corrections.length).toBeLessThanOrEqual(9);
    expect(v.correctionsLeft).toBe(2);
    expect(JSON.stringify(v)).not.toContain('causeId');
    const lt = v.corrections.find((c) => c.playerId === 1 && c.kind === 'lost_pass_block')!;
    const c = v.corrections.find((x) => x.playerId === 3 && x.kind === 'mental_communication')!;
    seat.apply({ type: 'seat.correct', optionId: lt.id, way: 'picture' }, 12);
    seat.apply({ type: 'seat.correct', optionId: c.id, way: 'words' }, 13);
    expect(seat.view(13).correctionsLeft).toBe(0);
    // The unit goes back out; later the left tackle loses again, the center does not repeat.
    s.at(40).push(outAgain(5), truthPlay(4, [{ type: 'contest', contest: 'pass_block', winnerId: 90, loserId: 1 }]));
    s.final = true;
    seat.finish(s);
    const corr = seat.roleRecords.filter((r) => r.kind === 'correction');
    expect(corr.map((r) => [r.entry, r.grade, r.workedOut])).toEqual([['1 lost_pass_block (picture)', 1, false], ['3 mental_communication (words)', 1, true]]);
    expect(seat.corrEffects.every((e) => e.right && e.factor < 1)).toBe(true);
    // Every later call of his side carries the corrections on the players he gave them to (engine tick/repeat.ts).
    const line = [[1, 'LT'], [2, 'LG'], [3, 'C'], [4, 'RG'], [5, 'RT']].map(([playerId, role]) => ({ playerId: playerId as number, role: role as string }));
    const d = { requestId: 9, type: 'snapping_call', snappingCall: { unit: 'offense', players: line } } as never;
    const r = seat.call(d, 50_000) as { decision: { snappingCall: { players: { playerId: number; repeat?: { kind: string; factor: number }[] }[] } } };
    const ps = r.decision.snappingCall.players;
    expect(ps.find((p) => p.playerId === 1)!.repeat).toEqual([{ kind: 'lost_pass_block', factor: seat.corrEffects[0]!.factor, add: 0 }]);
    expect(ps.find((p) => p.playerId === 3)!.repeat![0]!.kind).toBe('mental_communication');
    expect(ps.find((p) => p.playerId === 2)!.repeat).toBeUndefined();
  });
});

describe('corrections ride into the play (withRepeat)', () => {
  const d = { requestId: 1, type: 'opposing_call', opposingCall: { unit: 'defense', players: [{ playerId: 7, role: 'Mike' }, { playerId: 8, role: 'Will' }] } } as never;
  it('returns the same decision when nobody in the call carries a correction that changes anything', () => {
    expect(withRepeat(d, [])).toBe(d);
    expect(withRepeat(d, [{ playerId: 9, kind: 'foul_dpi', factor: 0.7, add: 0, correctionId: 'a', right: true }])).toBe(d);
    expect(withRepeat(d, [{ playerId: 7, kind: 'foul_dpi', factor: 1, add: 0, correctionId: 'b', right: false }])).toBe(d);
  });
  it('puts each man\'s corrections on him, in the order given', () => {
    const out = withRepeat(d, [
      { playerId: 7, kind: 'tackle_missed', factor: 0.8, add: 0, correctionId: 'a', right: true },
      { playerId: 7, kind: 'foul_dpi', factor: 1, add: 0.02, correctionId: 'b', right: false },
    ]) as unknown as { opposingCall: { players: { playerId: number; repeat?: unknown }[] } };
    expect(out.opposingCall.players[0]!.repeat).toEqual([{ kind: 'tackle_missed', factor: 0.8, add: 0 }, { kind: 'foul_dpi', factor: 1, add: 0.02 }]);
    expect(out.opposingCall.players[1]!.repeat).toBeUndefined();
  });
});

describe('the seat changes the game (SeatGamePort)', () => {
  const analystWorld = () => { const w = world(); w.jobs.set(50, { ...job('job:college.analyst', 4, 'whole_team', 'booth', 110), id: 50 }); return w; };
  const wrWorld = () => { const w = world(); const wr = w.jobs.get(8)!; w.jobs.set(8, { ...wr, positionGroup: 'WR', holderPersonId: 120 }); return w; };
  const note = (requestId: number, best: string) => ({ requestId, situation: { down: 4 } as never, truth: { best } });
  const eleven = (wrs: number[]) => [[1, 'LT'], [2, 'LG'], [3, 'C'], [4, 'RG'], [5, 'RT'], [10, 'Q'], [20, 'R'], [30, 'Y'], ...wrs.map((p, i) => [p, ['X', 'Z', 'H'][i]!])].map(([playerId, role]) => ({ playerId: playerId as number, role: role as string }));
  const dec = (requestId: number, players: { playerId: number; role: string }[]) =>
    ({ requestId, type: 'snapping_call', side: 0, optionId: null, snappingCall: { ...offenseCall('11'), players }, opposingCall: null, acceptedAtPlayClockTenths: 100, actor: { kind: 'staff', personId: 101 } }) as never;

  it('the head coach waits for the card and takes advice he follows (full trust) but not advice that came too late', () => {
    const seat = new LiveSeat(seatDayOf(analystWorld(), TEAM, 110, NO_CAP)!, 1, { headCoach: { analyticsTrust: 1, userTrust: 1 }, playClockS: 40 });
    expect(seat.lastDown(note(7, 'go'), 100_000)).toBe('wait');
    expect(seat.view(100).decision?.momentId).toBe(7);
    seat.apply({ type: 'seat.advise', momentId: 7, choice: 'go', reason: '' }, 105);
    expect(seat.lastDown(note(7, 'go'), 105_000)).toBe('go');
    expect(seat.lastDown(note(8, 'punt'), 200_000)).toBe('wait');
    expect(seat.lastDown(note(8, 'punt'), 233_000)).toBeNull(); // the 32 s card ran out with nothing sent
  });

  it('with no trust at all the head coach still follows at the base rate only, never more', () => {
    let taken = 0;
    for (let g = 1; g <= 200; g++) {
      const seat = new LiveSeat(seatDayOf(analystWorld(), TEAM, 110, NO_CAP)!, g, { headCoach: { analyticsTrust: 0, userTrust: 0 }, playClockS: 40 });
      seat.lastDown(note(1, 'go'), 0);
      seat.apply({ type: 'seat.advise', momentId: 1, choice: 'go', reason: '' }, 1);
      if (seat.lastDown(note(1, 'go'), 1000) === 'go') taken++;
    }
    expect(taken / 200).toBeGreaterThan(0.18);
    expect(taken / 200).toBeLessThan(0.42); // advice.followBase 0.3
  });

  it('the call waits for his substitution; a missed sub fields the wrong man, ten or twelve', () => {
    const seat = new LiveSeat(seatDayOf(wrWorld(), TEAM, 120, NO_CAP)!, 1, { rules: NO_CAP });
    expect(seat.call(dec(1, eleven([80, 81, 82])), 0)).toBeNull(); // first call: starters run on
    // 10 personnel to 11 with a new receiver 83 for 82: he sends 83 but forgets to take 82 off -> twelve.
    expect(seat.call(dec(2, eleven([80, 81, 83])), 10_000)).toBe('wait');
    seat.apply({ type: 'seat.substitute', sendIn: [83], takeOut: [] }, 12);
    const r = seat.call(dec(2, eleven([80, 81, 83])), 12_000);
    expect(r).not.toBe('wait');
    const out = r as { decision: { snappingCall: { players: { playerId: number }[] } }; timeout?: boolean } | null;
    if (out?.timeout) expect(out.decision.snappingCall.players).toHaveLength(11);
    else expect(out!.decision.snappingCall.players.map((p) => p.playerId)).toEqual([1, 2, 3, 4, 5, 10, 20, 30, 80, 81, 83, 82]);
  });

  it('fielded calls: wrong man keeps the slot, a missing man leaves ten, a man left on makes twelve', () => {
    const d = dec(5, eleven([80, 81, 83]));
    const players = eleven([80, 81, 83]);
    const ids = (x: unknown) => (x as { snappingCall: { players: { playerId: number; role: string }[] } }).snappingCall.players.map((p) => `${p.playerId}${p.role}`);
    expect(ids(fieldedDecision(d, players, [80, 81, 83], [80, 81, 82]))).toContain('82H');
    expect(ids(fieldedDecision(d, players, [80, 81, 83], [80, 81]))).toHaveLength(10);
    expect(ids(fieldedDecision(d, players, [80, 81, 83], [80, 81, 82, 83])).at(-1)).toBe('82extra');
  });
});
