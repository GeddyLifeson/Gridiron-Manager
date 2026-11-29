// The user's game-day seat below head coach in the live game (G-79 wiring; S5.1.1, S5.3, O7.4.1, O7.4.2). The head
// coach's sheet is built from the club's job rows in the live world (career seats `buildSheet`: one role per coach,
// headsets by role rank up to the rule's cap, the rest by hand signal and runner). The user's line decides what the
// console gives him: a caller's seat calls his own unit and nothing else; any other seat watches the staff call the
// game at real pace (the game never waits for him, O7.4.1) and works his panel: booth eyes, personnel relay,
// charting, advice, the position group. His headset is career seats' channel model: he hears his own channel only
// (the head coach may pick), every message arrives at its send time plus the sender's runner delay.
//
// Live grading: his booth looks and personnel relays are graded against the play records as they come (the same
// `gradeBooth`/`gradeRelay` as the seat core), so the role report after the game (S5.5.1) shows his entries beside
// what was played. The play record carries no shown pre-snap shell, so a pre-snap report is graded against the
// played look (disguise is not yet in the record: owed with the engine's shown-shell field).
import { seats } from '@gm/career';
import type { GameEvent, JobRecord, PlayRecord } from '@gm/schema';
import type { SeatUnit } from '../commands/game-calling/staff-seat.ts';
import { checkSeatCommand, type SeatCommand, type SeatRefusal } from '../commands/seats/index.ts';
import { buildRoleReportView, buildSeatView, type RoleReportView, type SeatView } from '../read-models/seats/index.ts';

/** The world tables the sheet reads: the club's job rows. */
export interface SeatWorldTables { readonly jobs: ReadonlyMap<number, JobRecord> }

/** The rule reader the seat needs (a resolved rule set). */
export interface SeatRuleReader {
  num(key: string): number;
  bool(key: string): boolean;
  keys(): readonly string[];
}

/** Rule values by key (career seats `RULE_KEYS`). `comm.headsets_max` 0 means the book states no cap. */
export function seatRulesOf(r: SeatRuleReader): seats.SeatRules {
  const has = new Set(r.keys());
  const cap = has.has('comm.headsets_max') ? r.num('comm.headsets_max') : 0;
  return {
    c2pAllowed: has.has('comm.c2p_allowed') ? r.bool('comm.c2p_allowed') : false,
    ...(cap > 0 ? { headsetsMax: cap } : {}),
    ...(has.has('comm.headset_failure_both_off') ? { headsetFailureBothOff: r.bool('comm.headset_failure_both_off') } : {}),
    ...(has.has('sub.late_half_twelve_clock_reset') ? { lateHalfTwelveClockReset: r.bool('sub.late_half_twelve_clock_reset') } : {}),
  };
}

/** The club's coaches as sheet seats: each held job with a game-day place, the play callers marked (S5.1.1). */
export function staffSeatsOf(w: SeatWorldTables, teamId: number, userPersonId: number | null): seats.StaffSeat[] {
  const rows = [...w.jobs.values()].filter((j) => j.teamId === teamId && j.holderPersonId !== null).sort((a, b) => a.id - b.id);
  return rows.map((j) => ({
    seatId: j.id, personId: j.holderPersonId!,
    job: { id: j.catalogueId, rung: j.rung, side: j.side, positionGroup: j.positionGroup, gamedaySeat: j.gamedaySeat },
    callsPlays: j.callsPlays, user: userPersonId !== null && j.holderPersonId === userPersonId,
  }));
}

/** The user's game day: the head coach's sheet, his own line on it, and his seat's layout. */
export interface SeatDay {
  readonly sheet: readonly seats.GamedayRole[];
  readonly line: seats.GamedayRole;
  readonly layout: seats.SeatLayout;
}

/** The sheet and the user's line, or null when the user holds no game-day seat on the club (quick start: no world). */
export function seatDayOf(w: SeatWorldTables, teamId: number, userPersonId: number | null, rules: seats.SeatRules): SeatDay | null {
  const sheet = seats.buildSheet(staffSeatsOf(w, teamId, userPersonId), rules);
  const line = seats.userLine(sheet);
  return line ? { sheet, line, layout: seats.seatLayout(line) } : null;
}

/** The role alone (no rules needed): what the console must know at kickoff. */
export function seatRoleOf(w: SeatWorldTables, teamId: number, userPersonId: number | null): seats.SeatRole | null {
  return seatDayOf(w, teamId, userPersonId, { c2pAllowed: false })?.line.role ?? null;
}

/**
 * Units the user keeps on the console for his role. The head coach keeps the session's default (game management;
 * each coordinator calls his own unit). A coordinator calls his unit only. Every other seat calls nothing: the staff
 * call the game and the console never waits for him (O7.4.1).
 */
export function keepForRole(role: seats.SeatRole | null): readonly SeatUnit[] | undefined {
  switch (role) {
    case null: case 'head_coach': return undefined;
    case 'caller_offense': return ['offense'];
    case 'caller_defense': return ['defense'];
    case 'special_teams_coordinator': return ['special_teams'];
    default: return [];
  }
}

/** True when the role may take a unit from a coordinator or hand one back during the game (the head coach's word). */
export const mayMoveUnits = (role: seats.SeatRole | null): boolean => role === null || role === 'head_coach';

/**
 * Pick pads in the staff's terms by booth role. Coverage by the record's coverage family; the front by rushers sent
 * (the count the play record carries); offensive personnel by group code (G1.1.1). Pads are what the user picks
 * from, not facts: the grade compares his pick to the record.
 */
const COVERAGE_PAD = ['cover0', 'cover1', 'cover2', 'cover3', 'cover4', 'cover6', 'two_man', 'other'] as const;
const FRONT_PAD = ['rush_3', 'rush_4', 'rush_5', 'rush_6', 'rush_7'] as const;
const PERSONNEL_PAD = ['personnel/10', 'personnel/11', 'personnel/12', 'personnel/13', 'personnel/20', 'personnel/21', 'personnel/22', 'personnel/23'] as const;

export function padFor(role: seats.SeatRole): readonly string[] {
  if (role === 'booth_coverage') return COVERAGE_PAD;
  if (role === 'booth_front') return FRONT_PAD;
  if (role === 'booth_offense' || role === 'charter') return PERSONNEL_PAD;
  return [];
}

/** The look the seat watches on one play, or null when the play is not his to watch. */
function lookOf(role: seats.SeatRole, rec: PlayRecord, userSide: 0 | 1): string | null {
  const userSnaps = rec.situation.offense === userSide;
  const c = rec.calls;
  if (role === 'booth_coverage' || role === 'booth_front') {
    if (!userSnaps || c.opposing.unit !== 'defense') return null;
    return role === 'booth_coverage' ? c.opposing.coverageFamily : `rush_${Math.min(7, Math.max(3, c.opposing.rushers))}`;
  }
  if (role === 'booth_offense' || role === 'charter') {
    if (userSnaps || c.snapping.unit !== 'offense') return null;
    return `personnel/${c.snapping.personnelCode}`;
  }
  return null;
}

const CHANNEL_OF_UNIT: Readonly<Record<string, seats.Channel>> = { offense: 'offense', defense: 'defense', kick: 'special_teams', return: 'special_teams' };
const CALLER_ROLE: Readonly<Record<seats.Channel, seats.SeatRole>> = {
  offense: 'caller_offense', defense: 'caller_defense', special_teams: 'special_teams_coordinator', head_coach: 'head_coach', analyst: 'game_management',
};

/** One call of the user's side as it goes out on the unit's channel (own team: its own call names are his to hear). */
function callBody(call: NonNullable<Extract<GameEvent, { type: 'decision_made' }>['decision']['snappingCall'] | Extract<GameEvent, { type: 'decision_made' }>['decision']['opposingCall']>): Readonly<Record<string, string | number | null>> {
  switch (call.unit) {
    case 'offense': return { call: call.playContentId ?? call.kind, personnel: call.personnelCode };
    case 'defense': return { call: call.callContentId ?? call.coverageFamily, front: call.frontId, rushers: call.rushers };
    case 'kick': return { call: call.callContentId ?? call.kickKind };
    case 'return': return { call: call.callContentId ?? call.returnKind };
  }
}

/** What the live seat reads from the game session: its events, the clock and the user's side. */
export interface SeatSessionLike {
  readonly events: readonly GameEvent[];
  readonly userSide: 0 | 1;
  readonly driver: { readonly nowMs: number };
  readonly final: boolean;
}

interface PendingLook { readonly phase: 'pre' | 'post'; readonly look: string; readonly atS: number }

/**
 * The user's seat during one live game: his headset (channel, booth line), his panel's commands, and the grading of
 * his booth work against each play record. Pure state over the session's events; the host feeds `hear` each frame.
 */
export class LiveSeat {
  readonly day: SeatDay;
  readonly gameId: number;
  private listener: seats.ListenerState;
  private readonly messages: seats.ChannelMessage[] = [];
  private readonly records: seats.RoleRecord[] = [];
  private readonly events: { kind: string; playId: number | null; entry: string | null; truth: string | null; seconds: number | null; simulated: boolean }[] = [];
  private seen = 0;
  private msgId = 0;
  private standing = false;
  private lastPlay: { readonly playId: number; readonly snapS: number; readonly look: string | null } | null = null;
  private pre: PendingLook | null = null;
  private post: PendingLook | null = null;
  private relay: { personnel: string; atS: number } | null = null;

  constructor(day: SeatDay, gameId: number) {
    this.day = day;
    this.gameId = gameId;
    this.listener = seats.startListening(day.line);
  }

  get role(): seats.SeatRole { return this.day.line.role; }
  /** A caller's seat holds the game for his calls; it is the console's own call sheet (O7.4.1). */
  get calls(): boolean { return this.day.layout.panel === 'call_sheet'; }
  get simulated(): boolean { return this.standing; }

  /** Takes in the session's new events at real second `nowS`: the staff's calls go out on their channels; each play grades the seat. */
  hear(s: SeatSessionLike): void {
    const nowS = s.driver.nowMs / 1000;
    for (; this.seen < s.events.length; this.seen++) {
      const e = s.events[this.seen]!;
      if (e.type === 'decision_made') this.onDecision(e.decision, s.userSide, nowS);
      else if (e.type === 'play_resolved') this.onPlay(e.record, s.userSide, nowS);
    }
  }

  private onDecision(d: Extract<GameEvent, { type: 'decision_made' }>['decision'], userSide: 0 | 1, nowS: number): void {
    if (d.side !== userSide) return;
    const call = d.type === 'snapping_call' ? d.snappingCall : d.type === 'opposing_call' ? d.opposingCall : null;
    if (!call) return;
    const channel = CHANNEL_OF_UNIT[call.unit]!;
    const from = this.day.sheet.find((r) => r.role === CALLER_ROLE[channel]) ?? this.day.sheet.find((r) => r.role === 'head_coach') ?? null;
    if (!from) return;
    this.messages.push({ ...seats.post(from, this.msgId++, nowS, 0, 'call', callBody(call)), channel });
  }

  private onPlay(rec: PlayRecord, userSide: 0 | 1, nowS: number): void {
    const look = lookOf(this.role, rec, userSide);
    // The post-snap answer of the play before closes when the next snap comes.
    this.closeLast(nowS);
    this.lastPlay = { playId: rec.index, snapS: nowS, look };
    if (look === null) { this.pre = null; return; }
    const booth = this.role === 'booth_coverage' || this.role === 'booth_front';
    if (booth && this.pre) {
      const g = seats.gradeBooth({ playId: rec.index, shown: look, played: look, snapS: nowS }, { playId: rec.index, phase: 'pre', look: this.pre.look, atS: this.pre.atS }, false);
      this.note('booth', rec.index, g.answer, g.truth, g.credit, null, g.windowS, fam(g.truth));
    }
    this.pre = null;
  }

  /** Grades the open play's post-snap answer (booth) or relay (personnel) once the next snap comes or the game ends. */
  private closeLast(nowS: number): void {
    const p = this.lastPlay;
    this.lastPlay = null;
    if (!p || p.look === null) { this.post = null; this.relay = null; return; }
    if (this.role === 'booth_coverage' || this.role === 'booth_front') {
      const a = this.post ? { playId: p.playId, phase: 'post' as const, look: this.post.look, atS: this.post.atS } : { playId: p.playId, phase: 'post' as const, look: null, atS: null };
      const g = seats.gradeBooth({ playId: p.playId, shown: p.look, played: p.look, snapS: p.snapS }, a, false);
      this.note('booth', p.playId, g.answer, g.truth, g.credit, g.seconds, g.windowS, fam(g.truth));
    } else {
      const r = this.relay;
      const truth = p.look.split('/')[1] ?? p.look;
      const arrives = r ? r.atS + this.day.line.reportDelayS : null;
      const g = seats.gradeRelay(truth, r?.personnel ?? null, arrives, nowS);
      this.note('relay', p.playId, r?.personnel ?? null, truth, g.score, r ? r.atS - p.snapS : null, nowS - p.snapS, 'personnel', g.inTime || !r ? null : 'late');
    }
    this.post = null;
    this.relay = null;
  }

  private note(kind: seats.RecordKind, playId: number, entry: string | null, truth: string | null, grade: number, seconds: number | null, windowS: number, family: string | null, error: 'late' | null = null): void {
    const simulated = this.standing;
    this.records.push({
      kind, role: this.role, seatId: this.day.line.seatId, gameId: this.gameId, playId, view: this.day.layout.view === 'booth_overhead' ? 'booth' : 'sideline',
      timeAvailableS: windowS, entry, truth, grade, seconds: seconds === null ? null : Math.round(seconds * 10) / 10, family, workedOut: null, error, simulated,
    });
    this.events.push({ kind, playId, entry, truth, seconds: seconds === null ? null : Math.round(seconds * 10) / 10, simulated });
  }

  /** One panel command at real second `nowS`; refused without the S5.1.1 right or for a channel he cannot hear. */
  apply(c: SeatCommand | { readonly type: string; readonly [k: string]: unknown }, nowS: number): SeatRefusal {
    const cmd = c as SeatCommand;
    const ok = checkSeatCommand(cmd, this.day.line.rights, seats.listenable(this.day.line));
    if (!ok.ok) return ok;
    const me = this.day.line;
    switch (cmd.type) {
      case 'seat.channel': this.listener = seats.selectChannel(this.listener, cmd.channel, nowS); break;
      case 'seat.standing_rules': this.standing = cmd.on; break;
      case 'seat.report_look': {
        const p = { phase: cmd.phase, look: cmd.look, atS: nowS };
        if (cmd.phase === 'pre') this.pre = p; else this.post = p;
        this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'report', { look: cmd.look, phase: cmd.phase }));
        break;
      }
      case 'seat.relay':
        this.relay = { personnel: cmd.personnel, atS: nowS };
        this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'report', { personnel: cmd.personnel }));
        break;
      case 'seat.flag': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'flag', { key: cmd.key })); break;
      case 'seat.advise': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'advice', { choice: cmd.choice, reason: cmd.reason })); break;
      case 'seat.warn': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'advice', { warning: cmd.text })); break;
      case 'seat.signal': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'line', { signal: cmd.signal })); break;
      case 'seat.report_line': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'line', { claim: cmd.claim })); break;
      case 'seat.suggest_call': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'call', { suggest: cmd.callId })); break;
      default: break;
    }
    return { ok: true };
  }

  /** The live seat view at real second `nowS` (no truth: index rule 9). */
  view(nowS: number): SeatView {
    const line = seats.boothLine(this.listener, this.messages, nowS);
    const open = this.lastPlay && this.lastPlay.look !== null && (this.role === 'booth_coverage' || this.role === 'booth_front')
      ? { ask: 'look', secondsLeft: Math.max(0, seats.answerWindowS(false) - (nowS - this.lastPlay.snapS)), phase: 'post' as const }
      : null;
    return buildSeatView({
      role: this.day.line, layout: this.day.layout, selectedChannel: this.listener.selected, listenable: seats.listenable(this.day.line),
      line, open, pad: padFor(this.role), corrections: [], correctionsLeft: 0, onField: null, simulated: this.standing,
    });
  }

  /** The role report after the game (S5.5.1): measures, then each graded event beside what was played. */
  report(s?: SeatSessionLike): RoleReportView {
    if (s) { this.hear(s); if (s.final) this.closeLast(s.driver.nowMs / 1000); }
    return buildRoleReportView(seats.roleReport(this.records), this.events);
  }

  /** Closes the last open play once the game is final and hands back the game's graded records (kept in the career). */
  finish(s: SeatSessionLike): readonly seats.RoleRecord[] {
    this.hear(s);
    if (s.final) this.closeLast(s.driver.nowMs / 1000);
    return this.records;
  }

  /** Graded records so far (for the season line and the career record). */
  get roleRecords(): readonly seats.RoleRecord[] { return this.records; }
}

const fam = (l: string | null): string | null => (l === null ? null : l.split('/')[0] ?? l);
