// The user's game-day seat below head coach in the live game (G-79 wiring; S5.1.1, S5.3, O7.4.1, O7.4.2). The head
// coach's sheet is built from the club's job rows in the live world (career seats `buildSheet`: one role per coach,
// headsets by role rank up to the rule's cap, the rest by hand signal and runner). The user's line decides what the
// console gives him: a caller's seat calls his own unit and nothing else; any other seat watches the staff call the
// game at real pace (the game never waits for him, O7.4.1) and works his panel: booth eyes, personnel relay,
// charting, advice, the position group. His headset is career seats' channel model: he hears his own channel only
// (the head coach may pick), every message arrives at its send time plus the sender's runner delay.
//
// Live grading: his booth looks, personnel relays and chart rows are graded against the play records as they come
// (the same `gradeBooth`/`gradeRelay`/`chartAccuracy` as the seat core), so the role report after the game (S5.5.1)
// shows his entries beside what was played. A pre-snap coverage report is graded against the shell the defense
// showed at the snap (`shownShell` on the record, J5.5.1 disguise) when the engine wrote one; otherwise against the
// played look.
//
// Game-management advice (S5.3.3): each last down of his side the staff priced (session `lastDownNotes`) opens a
// decision card with the prompt timer (`promptTimerS`, play clock from the rule set's `clock.play_clock_s`). His
// confirmed choice is graded with `resolveAdvice` against the best choice by the true chances (the adviser's truth
// price, never shown live), and `workedOut` is filled from the game once the head coach's own call plays out, only
// when that call was the one he advised (otherwise nobody can say how his advice would have gone).
import { seats } from '@gm/career';
import { seedFromNumber, stream } from '@gm/engine-core';
import { yardsFromOwnGoal, type Decision, type FieldGeometry, type GameEvent, type GameSituation, type JobRecord, type PlayRecord } from '@gm/schema';
import { choiceOf, resultAfter } from '../commands/game-calling/decision-record.ts';
import { distanceBand, fieldZone } from '../read-models/film/index.ts';
import type { SeatUnit, StaffIds } from '../commands/game-calling/staff-seat.ts';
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
  /** The user's job's position group (J1.4.1 role labels map onto it for substitutions); 'none' for jobs without one. */
  readonly group?: string;
}

/** The sheet and the user's line, or null when the user holds no game-day seat on the club (quick start: no world). */
export function seatDayOf(w: SeatWorldTables, teamId: number, userPersonId: number | null, rules: seats.SeatRules): SeatDay | null {
  const sheet = seats.buildSheet(staffSeatsOf(w, teamId, userPersonId), rules);
  const line = seats.userLine(sheet);
  return line ? { sheet, line, layout: seats.seatLayout(line), group: w.jobs.get(line.seatId)?.positionGroup ?? 'none' } : null;
}

/**
 * The seat team's game-day chart slots from the club's sheet (staff-seat `placeholderStaffChart` ids): the user in the
 * head coach's slot (the session's chart puts the user there and keeps what he holds), each coordinator from his
 * calling role, the assistant who takes game management from the real head coach when the user is below him (else
 * the side assistant), and the analyst from the booth's game-management seat. Slots nobody on the sheet fills are
 * left out; the user never fills a staff slot.
 */
export function seatStaffIdsOf(w: SeatWorldTables, teamId: number, userPersonId: number | null): Partial<StaffIds> {
  const sheet = seats.buildSheet(staffSeatsOf(w, teamId, userPersonId), { c2pAllowed: false });
  const first = (...roles: seats.SeatRole[]): number | undefined => {
    for (const role of roles) {
      const r = sheet.find((x) => x.role === role && x.personId !== userPersonId);
      if (r) return r.personId;
    }
    return undefined;
  };
  const ids: Record<string, number | undefined> = {
    ...(userPersonId === null ? {} : { headCoach: userPersonId }),
    offense: first('caller_offense'), defense: first('caller_defense'), specialTeams: first('special_teams_coordinator'),
    assistant: first('head_coach', 'caller_assistant', 'position_bench'), analyst: first('game_management', 'booth_offense', 'booth_coverage', 'booth_front'),
  };
  return Object.fromEntries(Object.entries(ids).filter(([, v]) => v !== undefined)) as Partial<StaffIds>;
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

/**
 * Coverage families by the shell they show before the snap (F10: Cover 3 and Cover 1 are one-high, Cover 2, 4, 6 and
 * two-man are two-high, Cover 0 has no deep safety). The engine's shell comes from the safeties' depths (engine-core
 * presnap `shellOf`); 'other' shows no fixed shell and is graded against the played look.
 */
const SHELL_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  zero: ['cover0'], one_high: ['cover1', 'cover3'], two_high: ['cover2', 'cover4', 'cover6', 'two_man'],
};

/** The look a pre-snap report is graded against: the shown shell's family nearest his answer, else the played look. */
export function shownLook(shell: string | undefined, played: string, answer: string | null): string {
  const fams = shell ? SHELL_FAMILIES[shell] : undefined;
  if (!fams) return played;
  const mine = answer === null ? null : answer.split('/')[0]!;
  if (mine !== null && fams.includes(mine)) return answer!;
  return fams.includes(played.split('/')[0]!) ? played : fams[0]!;
}

/** Chart pads (S5.3.2 row: down, distance, field zone, personnel, call family). Bands and zones are the film library's cut-ups (H2.2). */
export const CHART_PAD: Readonly<Record<string, readonly string[]>> = {
  down: ['1', '2', '3', '4'],
  distance: ['short', 'medium', 'long'],
  zone: ['backed_up', 'own_territory', 'opp_territory', 'red_zone', 'goal_line'],
  personnel: PERSONNEL_PAD.map((x) => x.split('/')[1]!),
  call: ['run', 'dropback_pass', 'quick_pass', 'play_action', 'movement_pass', 'screen', 'rpo', 'draw', 'qb_run', 'trick', ...COVERAGE_PAD],
};

/**
 * The chart row the film shows for one snap (truth), or null for kicks and tries. The opponent's offense: its
 * personnel and play family; the opponent's defense: its coverage family. Formation is left off: the record's
 * formation ids are content ids the charter has no pad for yet.
 */
export function chartTruth(rec: PlayRecord, userSide: 0 | 1, g: FieldGeometry | undefined): Record<string, string> | null {
  const s = rec.situation, c = rec.calls;
  if (s.down === null || s.distanceYd === null) return null;
  const row: Record<string, string> = { down: String(s.down), distance: distanceBand(s.distanceYd)! };
  if (g) row.zone = fieldZone(yardsFromOwnGoal(g, s.ballX, s.attackDir));
  if (s.offense !== userSide && c.snapping.unit === 'offense') { row.personnel = c.snapping.personnelCode; row.call = c.snapping.kind; return row; }
  if (s.offense === userSide && c.opposing.unit === 'defense') { row.call = c.opposing.coverageFamily; return row; }
  return null;
}

/**
 * Position group of each engine role label (J1.4.1; world season tick-content OFFENSE_ROLES and DEFENSE_ROLES, the
 * slot fits of seat-depth.ts). H, the second receiver-or-back slot, counts as a receiver as seat-depth places it first.
 */
export const ROLE_GROUP: Readonly<Record<string, string>> = {
  LT: 'OL', LG: 'OL', C: 'OL', RG: 'OL', RT: 'OL', Q: 'QB', QB: 'QB', R: 'RB', RB: 'RB', X: 'WR', Z: 'WR', H: 'WR', Y: 'TE', TE: 'TE',
  LDE: 'DL', LDT: 'DL', RDT: 'DL', RDE: 'DL', NT: 'DL', MIKE: 'LB', WILL: 'LB', SAM: 'LB', LCB: 'DB', RCB: 'DB', NB: 'DB', SS: 'DB', FS: 'DB',
};

/**
 * Players of a call in the group: by the player's own position group when the host knows it (`groupOf`), else by
 * his role label. A seat with no group ('none') sends every player of its side.
 */
export function groupPlayers(players: readonly { readonly playerId: number; readonly role: string }[], group: string, groupOf?: (playerId: number) => string | undefined): number[] {
  const of = (p: { playerId: number; role: string }) => groupOf?.(p.playerId) ?? ROLE_GROUP[p.role.toUpperCase()];
  return players.filter((p) => group === 'none' || of(p) === group).map((p) => p.playerId).sort((a, b) => a - b);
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
  /** The game's field, for the chart's field zone (absent: the zone is not charted). */
  readonly geometry?: FieldGeometry;
  /** Last downs of the user's side as the staff priced them (session `lastDownNotes`); `truth` is never shown live. */
  readonly lastDownNotes?: ReadonlyMap<number, LastDownMoment>;
  /** The game's rule set, for the play clock of the advice timer. */
  readonly rules?: { num(key: string): number; keys?(): readonly string[] };
}

/** The fields of a session `LastDownNote` the seat reads. */
export interface LastDownMoment {
  readonly requestId: number;
  readonly situation: GameSituation;
  readonly truth: { readonly best: string } | null;
}

/** The last-down choices a decision card offers (coach-ai `LAST_DOWN_CHOICES`). */
export const ADVICE_CHOICES = ['go', 'punt', 'field_goal'] as const;

/** Options for one live seat. */
export interface LiveSeatOptions {
  /** The AI head coach's trust in analytics and in the user (S5.3.3); absent: whether he followed is not drawn. */
  readonly headCoach?: { readonly analyticsTrust: number; readonly userTrust: number };
  /** Seed of the seat's draws (engine-core streams `seat.advice`, `seat.sub`); default the game id. */
  readonly seed?: number;
  /** The game's seat rule values (college late-half clock reset after 12 men); default none. */
  readonly rules?: seats.SeatRules;
  /** A player's own position group (PositionGroup), when the host knows it; role labels decide otherwise. */
  readonly groupOf?: (playerId: number) => string | undefined;
  /** A player's composure and learning style for corrections (S5.2.2); absent: the career seats defaults. */
  readonly playerOf?: (playerId: number) => seats.PlayerState | undefined;
  /** The play clock in seconds for the advice timer when the session's rules are not seen yet (`clock.play_clock_s`). */
  readonly playClockS?: number;
}

/** The last-down choices the head coach can take from advice. */
type LastDownChoice = (typeof ADVICE_CHOICES)[number];

/**
 * True causes of failure at his position on one play (S5.2.2, J6 contests lost, J4.5.3 mental errors, missed or
 * broken tackles, fouls committed), from the play's truth. Each names the player and a failure kind.
 */
export function causesOf(rec: PlayRecord, group: ReadonlySet<number>): seats.TrueCause[] {
  const out: seats.TrueCause[] = [];
  const add = (playerId: number, kind: string) => { if (group.has(playerId)) out.push({ id: `${rec.index}:${playerId}:${kind}`, playerId, kind, playIds: [rec.index] }); };
  for (const e of rec.truth?.events ?? []) {
    if (e.type === 'contest') add(e.loserId, `lost_${e.contest}`);
    else if (e.type === 'mental_error') add(e.playerId, `mental_${e.cause}`);
    else if (e.type === 'tackle_attempt' && e.outcome !== 'made') for (const t of e.tacklerIds) add(t, `tackle_${e.outcome}`);
    else if (e.type === 'foul_committed' && e.playerId !== null && !e.borderline) add(e.playerId, `foul_${e.foulId}`);
  }
  return out;
}

interface CorrWindow {
  readonly unit: 'offense' | 'defense';
  readonly opensS: number;
  readonly options: readonly seats.CorrectionOption[];
  readonly given: (seats.CorrectionGiven & { atS: number })[];
}

interface OpenSub {
  readonly requestId: number;
  readonly unit: 'offense' | 'defense';
  readonly personnel: string;
  readonly task: seats.SubTask;
  entry: seats.SubEntry | null;
}

interface OpenMoment {
  readonly moment: seats.DecisionMoment;
  readonly best: string | null;
  advice: seats.Advice | null;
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
  private chartOpen: { playId: number; snapS: number; truth: Record<string, string> } | null = null;
  private chartRow: { row: Readonly<Record<string, string | null>>; atS: number } | null = null;
  private readonly opts: LiveSeatOptions;
  private readonly momentsSeen = new Set<number>();
  private moment: OpenMoment | null = null;
  /** Advice records waiting for the head coach's call to play out: record index, request id, advised choice. */
  private readonly awaiting: { at: number; requestId: number; choice: string }[] = [];
  /** Whether the AI head coach followed each delivered advice, by request id (only with a head coach profile). */
  readonly followed = new Map<number, boolean>();
  /** Substitution (S5.2.1): his group on the field per unit after the last call, the players seen, the open task. */
  private readonly groupOnField: Record<'offense' | 'defense', number[]> = { offense: [], defense: [] };
  private readonly groupSeen = new Set<number>();
  private sub: OpenSub | null = null;
  private timeoutsLeft = 0;
  /** Corrections (S5.2.2): causes this series per unit, every cause this game, kinds seen, the open window. */
  private readonly seriesCauses: Record<'offense' | 'defense', seats.TrueCause[]> = { offense: [], defense: [] };
  private readonly gameCauses: seats.TrueCause[] = [];
  private readonly corrPlayers = new Set<number>();
  private readonly corrKinds = new Set<string>();
  private corr: CorrWindow | null = null;
  /** Corrections given and graded, waiting for the game's end to see whether the failure came back. */
  private readonly corrAwaiting: { at: number; playerId: number; kind: string; afterPlay: number }[] = [];
  private lastPlayIndex = 0;
  /** Repeat-chance effects of the corrections given (career seats `applyCorrections`), for the engine hook. */
  readonly corrEffects: seats.RepeatEffect[] = [];
  /** Consequences of graded substitutions (12 men, 10 men, wrong player), in order, for the role report. */
  readonly subResults: seats.SubResult[] = [];
  /** The session asks the seat before a call goes in (SeatGamePort): the advice the head coach took, the call as fielded. */
  private readonly adviceTaken = new Map<number, LastDownChoice | null>();
  private readonly fielded = new Map<number, { readonly decision: Decision; readonly timeout?: boolean } | null>();
  private playClockS: number | null = null;
  private readonly subClosed = new Map<number, { readonly r: seats.SubResult; readonly o: OpenSub }>();

  constructor(day: SeatDay, gameId: number, opts: LiveSeatOptions = {}) {
    this.day = day;
    this.gameId = gameId;
    this.opts = opts;
    this.listener = seats.startListening(day.line);
  }

  get role(): seats.SeatRole { return this.day.line.role; }
  /** A caller's seat holds the game for his calls; it is the console's own call sheet (O7.4.1). */
  get calls(): boolean { return this.day.layout.panel === 'call_sheet'; }
  get simulated(): boolean { return this.standing; }

  /** Takes in the session's new events at real second `nowS`: the staff's calls go out on their channels; each play grades the seat. */
  hear(s: SeatSessionLike): void {
    const nowS = s.driver.nowMs / 1000;
    this.notePlayClock(s);
    for (; this.seen < s.events.length; this.seen++) {
      const e = s.events[this.seen]!;
      if (e.type === 'decision_made') this.onDecision(e.decision, s.userSide, nowS);
      else if (e.type === 'play_resolved') this.onPlay(e.record, s.userSide, nowS, s.geometry);
      else if (e.type === 'drive_ended') this.onDriveEnded(e.drive.side === s.userSide ? 'offense' : 'defense', nowS);
    }
    if (this.sub && nowS - this.sub.task.calledAtS > seats.sp('sub.windowS')) this.closeSub();
    this.hearMoments(s, nowS);
    this.settleAdvice(s);
  }

  // ---------- S5.2.2 corrections between series ----------

  private get corrects(): boolean { return this.day.line.rights.includes('correct'); }
  private coversUnit(unit: 'offense' | 'defense'): boolean { const side = this.day.line.side; return side === 'whole_team' || side === unit; }

  /** One play of his side: the true causes at his position, and every failure kind seen for the decoys. */
  private collectCauses(rec: PlayRecord, userSide: 0 | 1): void {
    this.lastPlayIndex = rec.index;
    if (!this.corrects || !rec.truth) return;
    const userSnaps = rec.situation.offense === userSide;
    const unit = userSnaps ? (rec.calls.snapping.unit === 'offense' ? 'offense' : null) : (rec.calls.opposing.unit === 'defense' ? 'defense' : null);
    if (unit === null || !this.coversUnit(unit)) return;
    const players = unit === 'offense' ? rec.calls.snapping.players : rec.calls.opposing.players;
    const group = new Set(groupPlayers(players, this.day.group ?? 'none', this.opts.groupOf));
    const found = causesOf(rec, group);
    this.seriesCauses[unit].push(...found);
    this.gameCauses.push(...found);
    for (const p of group) this.corrPlayers.add(p);
    for (const c of found) this.corrKinds.add(c.kind);
  }

  /**
   * His unit comes off the field: the correction window opens with the list (S5.2.2): every true cause of the series
   * plus decoys: failure kinds seen this game paired with players of his group it did not happen to. Two decoys per
   * real cause (`corr.decoysPerCause`): a diagnostic choice works best with three options per item, beyond which
   * plausible wrong answers run out (fact F-seat-0001). No window when nothing failed.
   */
  private onDriveEnded(unit: 'offense' | 'defense', nowS: number): void {
    if (!this.corrects || !this.coversUnit(unit)) return;
    if (this.corr) this.closeCorr(nowS);
    const causes = this.seriesCauses[unit];
    this.seriesCauses[unit] = [];
    if (!causes.length) return;
    const st = stream(seedFromNumber(this.opts.seed ?? this.gameId), 'seat.corr', [this.lastPlayIndex, unit]);
    const catalogue = [...this.corrPlayers].sort((a, b) => a - b).flatMap((playerId) => [...this.corrKinds].sort().map((kind) => ({ playerId, kind })));
    const options = seats.correctionList(causes, catalogue, causes.length * seats.sp('corr.decoysPerCause'), () => st.uniform());
    this.corr = { unit, opensS: nowS, options, given: [] };
  }

  /** The unit goes back out: the corrections given in the window apply and are graded (right = names a real cause). */
  private closeCorr(nowS: number): void {
    const w = this.corr;
    this.corr = null;
    if (!w) return;
    const players = [...new Set(w.options.map((o) => o.playerId))].flatMap((id) => { const p = this.opts.playerOf?.(id); return p ? [p] : []; });
    const st = stream(seedFromNumber(this.opts.seed ?? this.gameId), 'seat.corr.apply', [this.lastPlayIndex, w.unit]);
    const effects = seats.applyCorrections(w.options, w.given, players, { kind: 'user' }, { opensS: w.opensS, closesS: nowS }, () => st.uniform());
    this.corrEffects.push(...effects);
    for (const e of effects) {
      const o = w.options.find((x) => x.id === e.correctionId)!;
      const g = w.given.find((x) => x.optionId === e.correctionId)!;
      this.note('correction', this.lastPlayIndex, `${o.playerId} ${o.kind} (${g.way})`, w.options.filter((x) => x.causeId !== null).map((x) => `${x.playerId} ${x.kind}`).join('; '), e.right ? 1 : 0, g.atS - w.opensS, nowS - w.opensS, o.kind);
      if (e.right) this.corrAwaiting.push({ at: this.records.length - 1, playerId: o.playerId, kind: o.kind, afterPlay: this.lastPlayIndex });
    }
  }

  /** At the final: a right correction worked out when that failure did not come back for that player. */
  private settleCorrections(): void {
    for (const w of this.corrAwaiting.splice(0)) {
      const back = this.gameCauses.some((c) => c.playerId === w.playerId && c.kind === w.kind && c.playIds[0]! > w.afterPlay);
      this.records[w.at] = { ...this.records[w.at]!, workedOut: !back };
    }
  }

  // ---------- S5.2.1 substitution ----------

  private get substitutes(): boolean { return this.day.line.rights.some((r) => r === 'substitute_group' || r === 'send_players'); }

  /** A personnel call of his side: the players his group must have on the field (only when a change is needed). */
  private openSub(requestId: number, call: { readonly unit: string; readonly players: readonly { playerId: number; role: string }[]; readonly personnelCode?: string }, nowS: number): void {
    if (call.unit !== 'offense' && call.unit !== 'defense') return;
    const side = this.day.line.side;
    if (side !== 'whole_team' && side !== call.unit) return;
    if (this.sub) this.closeSub();
    const unit = call.unit;
    const required = groupPlayers(call.players, this.day.group ?? 'none', this.opts.groupOf);
    const before = this.groupOnField[unit];
    for (const p of required) this.groupSeen.add(p);
    this.groupOnField[unit] = required;
    if (required.length === before.length && required.every((p, i) => p === before[i])) return;
    this.sub = {
      requestId, unit, personnel: call.personnelCode ?? '', entry: null,
      task: { required, onFieldGroup: before, othersOnField: call.players.length - required.length, calledAtS: nowS, side: unit, tempo: false, lateCall: false, afterTwoMinuteTimeout: false, timeoutsLeft: this.timeoutsLeft },
    };
  }

  /** Grades the open substitution with `resolveSub` (late or missing entries leave the group as it was). */
  private closeSub(): seats.SubResult | null {
    const o = this.sub;
    this.sub = null;
    if (!o) return null;
    const st = stream(seedFromNumber(this.opts.seed ?? this.gameId), 'seat.sub', [o.requestId]);
    const e = o.entry ?? { sendIn: [], takeOut: [], atS: null };
    const r = seats.resolveSub(o.task, e, this.opts.rules ?? { c2pAllowed: false }, () => st.uniform());
    this.subResults.push(r);
    this.subClosed.set(o.requestId, { r, o });
    const list = (xs: readonly number[]) => xs.join(',');
    const error = !r.onTime ? 'late' : r.correct ? null : 'wrong';
    this.note('substitution', o.requestId, o.entry ? `in ${list(e.sendIn)} out ${list(e.takeOut)} -> ${list(r.onField)}` : null, list(o.task.required), r.correct && r.onTime ? 1 : 0,
      e.atS === null ? null : e.atS - o.task.calledAtS, seats.sp('sub.windowS'), o.personnel ? `personnel/${o.personnel}` : 'personnel', error);
    return r;
  }

  // ---------- S5.3.3 game-management advice ----------

  /** Opens a decision card for each new last down the staff priced; closes the open one when its timer runs out. */
  private hearMoments(s: SeatSessionLike, nowS: number): void {
    if (this.moment && nowS > this.deadline(this.moment)) this.closeMoment();
    if (!this.day.line.rights.includes('advise') || !s.lastDownNotes) return;
    for (const n of [...s.lastDownNotes.values()].sort((a, b) => a.requestId - b.requestId)) {
      if (this.momentsSeen.has(n.requestId)) continue;
      this.momentsSeen.add(n.requestId);
      if (this.moment) this.closeMoment();
      this.openMoment(n, nowS);
    }
  }

  private notePlayClock(s: SeatSessionLike): void {
    if (this.playClockS !== null || !s.rules) return;
    const has = s.rules.keys ? s.rules.keys().includes('clock.play_clock_s') : true;
    if (has) this.playClockS = s.rules.num('clock.play_clock_s');
  }

  private openMoment(n: LastDownMoment, nowS: number): void {
    this.momentsSeen.add(n.requestId);
    if (this.moment) this.closeMoment();
    const playClockLeftS = this.playClockS ?? this.opts.playClockS ?? 0;
    this.moment = { moment: { id: n.requestId, kind: 'fourth_down', openedAtS: nowS, playClockLeftS }, best: n.truth?.best ?? null, advice: null };
  }

  /**
   * SeatGamePort: a last down the staff priced. The head coach waits for the card (it is timed off the play clock);
   * once it closes he takes the advice when it arrived in time and he follows it (S5.3.3 `followChance`: his trust in
   * analytics and in the user). Without a head coach profile nobody can say he followed, so he decides alone.
   */
  lastDown(note: LastDownMoment, nowMs: number): LastDownChoice | 'wait' | null {
    if (!this.day.line.rights.includes('advise')) return null;
    const nowS = nowMs / 1000;
    if (!this.momentsSeen.has(note.requestId)) this.openMoment(note, nowS);
    const m = this.moment;
    if (m && m.moment.id === note.requestId) {
      if (m.advice === null && nowS <= this.deadline(m)) return 'wait';
      this.closeMoment();
    }
    return this.adviceTaken.get(note.requestId) ?? null;
  }

  /**
   * SeatGamePort: the staff's call of his side before it goes in. When it changes his group's players the call waits
   * for his substitution (S5.2.1, `sub.windowS`); then the players who really reached the field go in the call: a
   * wrong man in a package keeps the slot, a man who never came on leaves the unit at ten, a man who never came off
   * makes twelve (the engine flags it, B2.4). A burned timeout lets them fix it (the call goes in as called).
   */
  /** SeatGamePort: the corrections he gave, in force for every later snap of the game (engine tick/repeat.ts). */
  repeat(): Record<string, { kind: string; factor: number }[]> | null { return repeatMap(this.corrEffects); }

  call(d: Decision, nowMs: number): { readonly decision: Decision; readonly timeout?: boolean } | 'wait' | null {
    if (this.fielded.has(d.requestId)) return this.fielded.get(d.requestId)!;
    const call = d.snappingCall ?? d.opposingCall;
    if (!this.substitutes || !call || (call.unit !== 'offense' && call.unit !== 'defense')) return null;
    const nowS = nowMs / 1000;
    // The unit's first call of the game: the starters run on together as called; nothing to change yet.
    if (this.groupOnField[call.unit].length === 0 && this.sub?.requestId !== d.requestId) {
      this.groupOnField[call.unit] = groupPlayers(call.players, this.day.group ?? 'none', this.opts.groupOf);
      this.fielded.set(d.requestId, null);
      return null;
    }
    if (!this.subClosed.has(d.requestId)) {
      if (this.sub?.requestId !== d.requestId) {
        this.openSub(d.requestId, call, nowS);
        if (this.sub?.requestId !== d.requestId) { this.fielded.set(d.requestId, null); return null; }
      }
      if (this.sub!.entry === null && nowS - this.sub!.task.calledAtS <= seats.sp('sub.windowS')) return 'wait';
      this.closeSub();
    }
    const { r, o } = this.subClosed.get(d.requestId)!;
    const out = r.consequence === 'none' ? null
      : r.consequence === 'timeout_burned' ? { decision: d, timeout: true }
        : { decision: fieldedDecision(d, call.players, o.task.required, r.onField) };
    if (r.consequence !== 'timeout_burned') this.groupOnField[o.unit] = [...r.onField];
    this.fielded.set(d.requestId, out);
    return out;
  }

  private deadline(m: OpenMoment): number { return m.moment.openedAtS + seats.promptTimerS(m.moment); }

  /** Grades the open card (S5.3.3): delivered only if confirmed before the timer; matched against the true best. */
  private closeMoment(): void {
    const m = this.moment;
    this.moment = null;
    if (!m || m.best === null) return;
    const hc = this.opts.headCoach;
    const st = stream(seedFromNumber(this.opts.seed ?? this.gameId), 'seat.advice', [m.moment.id]);
    const draw = (): number => st.uniform();
    const out = seats.resolveAdvice(m.moment, m.advice, m.best, hc ?? { analyticsTrust: 0, userTrust: 0 }, draw);
    if (hc && out.followed !== null) this.followed.set(m.moment.id, out.followed);
    const a = out.delivered ? m.advice : null;
    this.adviceTaken.set(m.moment.id, a && hc && out.followed ? (a.choice as LastDownChoice) : null);
    const timer = seats.promptTimerS(m.moment);
    this.note('advice', m.moment.id, a?.choice ?? null, m.best, out.matchedModel ? 1 : 0, a && a.confirmedAtS !== null ? a.confirmedAtS - m.moment.openedAtS : null, timer, m.moment.kind);
    if (a) this.awaiting.push({ at: this.records.length - 1, requestId: m.moment.id, choice: a.choice });
  }

  /** Fills `workedOut` of advice records once the head coach's call has played out (decision-record `resultAfter`). */
  private settleAdvice(s: SeatSessionLike): void {
    for (let i = this.awaiting.length - 1; i >= 0; i--) {
      const w = this.awaiting[i]!;
      const at = s.events.findIndex((e) => e.type === 'decision_made' && e.decision.requestId === w.requestId && e.decision.side === s.userSide);
      if (at < 0) { if (s.final) this.awaiting.splice(i, 1); continue; }
      const chosen = choiceOf((s.events[at] as Extract<GameEvent, { type: 'decision_made' }>).decision);
      let worked: boolean | null = null;
      if (chosen !== null && chosen === w.choice) {
        const r = resultAfter(s.events, at, chosen, s.userSide);
        if (r === 'unclear' && chosen !== 'punt' && !s.final) continue;
        worked = r === 'unclear' ? null : r === 'worked';
      }
      const rec = this.records[w.at]!;
      this.records[w.at] = { ...rec, workedOut: worked };
      this.awaiting.splice(i, 1);
    }
  }

  private onDecision(d: Extract<GameEvent, { type: 'decision_made' }>['decision'], userSide: 0 | 1, nowS: number): void {
    if (d.side !== userSide) return;
    const call = d.type === 'snapping_call' ? d.snappingCall : d.type === 'opposing_call' ? d.opposingCall : null;
    if (!call) return;
    if (this.corr && call.unit === this.corr.unit) this.closeCorr(nowS);
    if (this.substitutes && !this.fielded.has(d.requestId)) this.openSub(d.requestId, call as Parameters<LiveSeat['openSub']>[1], nowS);
    const channel = CHANNEL_OF_UNIT[call.unit]!;
    const from = this.day.sheet.find((r) => r.role === CALLER_ROLE[channel]) ?? this.day.sheet.find((r) => r.role === 'head_coach') ?? null;
    if (!from) return;
    this.messages.push({ ...seats.post(from, this.msgId++, nowS, 0, 'call', callBody(call)), channel });
  }

  private onPlay(rec: PlayRecord, userSide: 0 | 1, nowS: number, g?: FieldGeometry): void {
    const look = lookOf(this.role, rec, userSide);
    if (rec.situation.timeoutsLeft) this.timeoutsLeft = rec.situation.timeoutsLeft[userSide];
    this.collectCauses(rec, userSide);
    // The post-snap answer and the chart row of the play before close when the next snap comes.
    this.closeLast(nowS);
    this.closeChart();
    const truth = this.day.line.rights.includes('chart') ? chartTruth(rec, userSide, g) : null;
    this.chartOpen = truth ? { playId: rec.index, snapS: nowS, truth } : null;
    this.lastPlay = { playId: rec.index, snapS: nowS, look };
    if (look === null) { this.pre = null; return; }
    const booth = this.role === 'booth_coverage' || this.role === 'booth_front';
    if (booth && this.pre) {
      const shell = (rec as PlayRecord & { readonly shownShell?: string }).shownShell;
      const shown = this.role === 'booth_coverage' ? shownLook(shell, look, this.pre.look) : look;
      const g = seats.gradeBooth({ playId: rec.index, shown, played: look, snapS: nowS }, { playId: rec.index, phase: 'pre', look: this.pre.look, atS: this.pre.atS }, false);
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

  /** Grades the open play's chart row (S5.3.2): field accuracy against the film's row; an empty row scores 0. */
  private closeChart(): void {
    const c = this.chartOpen;
    this.chartOpen = null;
    if (!c) { this.chartRow = null; return; }
    const r = this.chartRow;
    this.chartRow = null;
    const grade = seats.chartAccuracy([c.truth], [r?.row ?? {}]) / 100;
    const show = (x: Readonly<Record<string, string | null>>) => Object.keys(c.truth).map((k) => x[k] ?? '-').join(' ');
    this.note('chart', c.playId, r ? show(r.row) : null, show(c.truth), Math.round(grade * 1000) / 1000, r ? r.atS - c.snapS : null, 0, 'chart');
  }

  private note(kind: seats.RecordKind, playId: number, entry: string | null, truth: string | null, grade: number, seconds: number | null, windowS: number, family: string | null, error: 'late' | 'wrong' | null = null): void {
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
      case 'seat.chart_row':
        if (this.chartOpen) this.chartRow = { row: { ...(this.chartRow?.row ?? {}), ...cmd.row }, atS: nowS };
        break;
      case 'seat.flag': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'flag', { key: cmd.key })); break;
      case 'seat.advise':
        if (this.moment && this.moment.moment.id === cmd.momentId && this.moment.advice === null && (ADVICE_CHOICES as readonly string[]).includes(cmd.choice)) {
          this.moment.advice = { momentId: cmd.momentId, choice: cmd.choice, reason: cmd.reason, confirmedAtS: nowS };
        }
        this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'advice', { choice: cmd.choice, reason: cmd.reason })); break;
      case 'seat.warn': this.messages.push(seats.post(me, this.msgId++, nowS, 0, 'advice', { warning: cmd.text })); break;
      case 'seat.correct':
        if (this.corr && this.corr.given.length < seats.sp('corr.maxPerSeries') && this.corr.options.some((o) => o.id === cmd.optionId) && !this.corr.given.some((g) => g.optionId === cmd.optionId)) {
          this.corr.given.push({ optionId: cmd.optionId, way: cmd.way, atS: nowS });
        }
        break;
      case 'seat.substitute':
        if (this.sub && this.sub.entry === null) this.sub.entry = { sendIn: [...cmd.sendIn], takeOut: [...cmd.takeOut], atS: nowS };
        break;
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
      line, open, pad: padFor(this.role), simulated: this.standing,
      corrections: this.corr ? this.corr.options.filter((o) => !this.corr!.given.some((g) => g.optionId === o.id)).map((o) => ({ id: o.id, playerId: o.playerId, kind: o.kind })) : [],
      correctionsLeft: this.corr ? Math.max(0, seats.sp('corr.maxPerSeries') - this.corr.given.length) : 0,
      onField: this.substitutes ? (this.sub ? this.sub.task.onFieldGroup.length + this.sub.task.othersOnField : null) : null,
      sub: this.sub ? {
        callId: this.sub.requestId, unit: this.sub.unit, personnel: this.sub.personnel, onField: this.sub.task.onFieldGroup,
        group: [...this.groupSeen].sort((a, b) => a - b), secondsLeft: Math.max(0, seats.sp('sub.windowS') - (nowS - this.sub.task.calledAtS)), sent: this.sub.entry !== null,
      } : null,
      decision: this.moment ? {
        momentId: this.moment.moment.id, kind: this.moment.moment.kind, options: ADVICE_CHOICES,
        secondsLeft: Math.max(0, this.deadline(this.moment) - nowS), sent: this.moment.advice?.choice ?? null,
      } : null,
      chart: this.chartOpen ? { playId: this.chartOpen.playId, fields: Object.fromEntries(Object.keys(this.chartOpen.truth).map((k) => [k, CHART_PAD[k] ?? []])), filled: this.chartRow?.row ?? {} } : null,
    });
  }

  /** The role report after the game (S5.5.1): measures, then each graded event beside what was played. */
  report(s?: SeatSessionLike): RoleReportView {
    if (s) { this.hear(s); if (s.final) this.closeAll(s); }
    return buildRoleReportView(seats.roleReport(this.records), this.events);
  }

  /** Closes the last open play once the game is final and hands back the game's graded records (kept in the career). */
  finish(s: SeatSessionLike): readonly seats.RoleRecord[] {
    this.hear(s);
    if (s.final) this.closeAll(s);
    return this.records;
  }

  private closeAll(s: SeatSessionLike): void {
    this.closeSub();
    this.closeCorr(s.driver.nowMs / 1000);
    this.settleCorrections();
    this.closeLast(s.driver.nowMs / 1000);
    this.closeChart();
    this.closeMoment();
    this.settleAdvice(s);
  }

  /** Graded records so far (for the season line and the career record). */
  get roleRecords(): readonly seats.RoleRecord[] { return this.records; }
}

const fam = (l: string | null): string | null => (l === null ? null : l.split('/')[0] ?? l);

/**
 * The corrections in force by player id (S5.2.2), for the engine (`PlayInput.repeat`, tick/repeat.ts): every effect of
 * the game so far, in the order given (kind `*`: every failure of a hesitant man). A correction that changes nothing (factor 1) is left off. Null when none.
 */
export function repeatMap(effects: readonly seats.RepeatEffect[]): Record<string, { kind: string; factor: number }[]> | null {
  const by: Record<string, { kind: string; factor: number }[]> = {};
  let any = false;
  for (const e of effects) {
    if (e.factor === 1) continue;
    (by[String(e.playerId)] ??= []).push({ kind: e.kind, factor: e.factor });
    any = true;
  }
  return any ? by : null;
}

/**
 * The call with the players who reached the field (S5.2.1). Slots of his group keep their order: a required man who
 * is on keeps his slot; one who never came on gives his slot to a man of the group who should have gone off (wrong
 * player), else the slot is empty (ten men); a man left over goes in last (twelve men). Other groups are untouched.
 */
export function fieldedDecision(d: Decision, players: readonly { readonly playerId: number; readonly role: string }[], required: readonly number[], onField: readonly number[]): Decision {
  const req = new Set(required), on = new Set(onField);
  const spare = onField.filter((p) => !req.has(p));
  const out: { playerId: number; role: string }[] = [];
  for (const p of players) {
    if (!req.has(p.playerId) || on.has(p.playerId)) { out.push({ playerId: p.playerId, role: p.role }); continue; }
    const w = spare.shift();
    if (w !== undefined) out.push({ playerId: w, role: p.role });
  }
  for (const w of spare) out.push({ playerId: w, role: 'extra' });
  if (d.snappingCall) return { ...d, snappingCall: { ...d.snappingCall, players: out } as typeof d.snappingCall };
  return { ...d, opposingCall: { ...d.opposingCall!, players: out } as NonNullable<typeof d.opposingCall> };
}
