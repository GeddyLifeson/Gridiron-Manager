// The call-speed drill in a career's coaching school (N5.3.1, G-94 `school.drills`). Each rep is a play call made from
// the user's own offense call sheet (G7, the football desk's sheet) inside the play clock. The screen times the rep
// (the only clock is the user's own, read in app-ui); this module draws the situation, grades the rep and keeps the
// records in `career.school`, so they ride in the career save. No career effect (N5.3.1 rule 3).
//
// How a rep is graded (N5.3.1 rules 1 and 2):
// - Time allowed: the play clock less the radio cut-off (rule set `comm.c2p_cutoff_seconds`) less the time to say the
//   chosen call (its spoken length, G4.3.1), through teaching `callDeadline`. The first snap of a drive follows a
//   change of possession, so it gets the after-stoppage play clock.
// - Right section: the box the console's own automatic focus opens for the situation (`focusBox`, the sheet's own
//   rules in the user's order, then the base box for the down). A call from another box is "wrong section".
// - The drive goes on from the call: the play is run through the reference resolver (J14, the engine's quick
//   outcome model) against a league-average defense, and the next situation follows from where the ball died.
//
// Simplifications, flagged: every player on both sides is league-average (attributes 50) and the defense is one
// four-man-rush Cover 3 call; fouls are not enforced; only the user's offense scores (a touchdown counts 6, the try
// is not drilled); a drive starts at the rule set's kickoff touchback line, and a drive stopped on third down ends
// there (the fourth-down choice is the kicking game's, I4, not a call from the offense sheet). None of this reaches the career.
import { DMATH, field, seedFromNumber, stream, streamSource } from '@gm/engine-core';
import { resolver } from '@gm/resolver-reference';
import { resolveRuleSet } from '@gm/rules-data';
import {
  ATTRIBUTE_IDS, NEUTRAL_ENVIRONMENT, yardsToGoal, xAtYardsToGoal,
  type FieldedPlayer, type OffenseCall, type PlayInput, type SimPlayer, type SimTeam,
} from '@gm/schema';
import type { loop } from '@gm/world';
import { focusBox, type CallSheet } from '../commands/game-calling/sheet.ts';
import { callDeadline, isLate, summarizeCallSession, type CallRep, type CallSession, type TeachingRules } from '../teaching/index.ts';
import { param } from '../teaching/params.ts';
import { toConsoleSheet } from '../sheet-bridge/console.ts';
import type { FootballDesk } from './football-desk.ts';
import { schoolStoreOf, SCHOOL_KEY, type SchoolStore } from './team-school.ts';

export type { CallSheet } from '../commands/game-calling/sheet.ts';

/** The user's offense call sheet as the console reads it: the drill calls from what he would call from in a game. */
export function drillSheetOf(desk: Pick<FootballDesk, 'sheets' | 'contentBook'>): CallSheet {
  return toConsoleSheet(desk.sheets().offense, { book: desk.contentBook() }).sheet;
}

type LiveWorld = loop.LiveWorld;

/** The drill's game situation: one offense drive after another through a game. */
export interface CallDrive {
  readonly drive: number;
  /** Reps answered over the whole drill (the play number of the resolver's stream scope). */
  readonly play: number;
  readonly quarter: number;
  readonly clockS: number;
  readonly down: 1 | 2 | 3 | 4;
  readonly distance: number;
  /** Yards from the ball to the goal line being attacked. */
  readonly toGoal: number;
  /** User's score minus the opponent's. */
  readonly scoreDiff: number;
  /** The snap follows a change of possession (after-stoppage play clock). */
  readonly newDrive: boolean;
}

export interface CallEntryCard { readonly id: string; readonly label: string; readonly spokenTenths: number }
export interface CallBoxCard { readonly id: string; readonly title: string; readonly entries: readonly CallEntryCard[] }

/** The next rep: the situation and the sheet's boxes to call from. */
export interface CallCard {
  readonly id: string;
  readonly situation: CallDrive;
  /** Seconds allowed before the cut-off for a call with no spoken length (the screen's countdown). */
  readonly windowS: number;
  /** Rep number inside the session, from 1, and the session's length (teaching `callSpeedReps`). */
  readonly rep: number;
  readonly reps: number;
  readonly radio: boolean;
  readonly boxes: readonly CallBoxCard[];
}

export interface CallAnswer { readonly boxId: string; readonly entryId: string; readonly seconds: number }

export interface CallReview {
  readonly card: CallCard;
  readonly label: string;
  readonly seconds: number;
  readonly deadline: number;
  readonly late: boolean;
  readonly correctSection: boolean;
  /** Title of the box the sheet's rules open for the situation, or null when no box fits. */
  readonly sectionTitle: string | null;
  readonly gainedYd: number;
  readonly result: 'gain' | 'incomplete' | 'touchdown' | 'turnover' | 'fourth_down';
  /** Session just finished: its median and worst time and its late count (N5.3.1 outputs). */
  readonly session: { readonly median: number; readonly worst: number; readonly late: number; readonly correctShare: number } | null;
}

/** The store's call-speed records (`career.school`): finished sessions, the open one and the drive. */
export interface CallStore {
  readonly sessions: readonly CallSession[];
  readonly open: readonly CallRep[];
  readonly drive: CallDrive | null;
  readonly last: CallReview | null;
}

const EMPTY: CallStore = { sessions: [], open: [], drive: null, last: null };

export function callStoreOf(w: LiveWorld): CallStore {
  return schoolStoreOf(w).call ?? EMPTY;
}

/** Finished sessions, for the school view's chart (N5.3.1: results chart time to call across sessions). */
export function callSessionsOf(w: LiveWorld): readonly CallSession[] { return callStoreOf(w).sessions; }

interface DrillRules { readonly teaching: TeachingRules; readonly periodS: number; readonly touchbackLine: number }

function drillRules(ruleSetId: string, teaching: TeachingRules): DrillRules {
  const rs = resolveRuleSet(ruleSetId);
  return { teaching, periodS: rs.num('clock.period_length_s'), touchbackLine: rs.num('kickoff.touchback_yardline') };
}

function freshDrive(r: DrillRules, prev: CallDrive | null): CallDrive {
  if (!prev) return { drive: 1, play: 0, quarter: 1, clockS: r.periodS, down: 1, distance: 10, toGoal: 100 - r.touchbackLine, scoreDiff: 0, newDrive: true };
  return { ...prev, drive: prev.drive + 1, down: 1, distance: 10, toGoal: 100 - r.touchbackLine, newDrive: true };
}

function boxesOf(sheet: CallSheet): CallBoxCard[] {
  return sheet.boxes
    .map((b) => ({ id: b.id, title: b.title, entries: b.entries.filter((e) => e.call.unit === 'offense' && e.readiness !== 'not_installed').map((e) => ({ id: e.id, label: e.label, spokenTenths: e.spokenTenths })) }))
    .filter((b) => b.entries.length > 0);
}

/** The next rep, or null when the sheet holds no offense call to make. */
export function seatCallCard(w: LiveWorld, ruleSetId: string, teaching: TeachingRules, sheet: CallSheet | null): CallCard | null {
  if (!sheet) return null;
  const boxes = boxesOf(sheet);
  if (boxes.length === 0) return null;
  const s = callStoreOf(w);
  const r = drillRules(ruleSetId, teaching);
  const drive = s.drive ?? freshDrive(r, null);
  return {
    id: `call.${drive.play + 1}`, situation: drive, windowS: callDeadline(teaching, drive.newDrive, 0),
    rep: s.open.length + 1, reps: param('callSpeedReps'), radio: teaching.radioAllowed, boxes,
  };
}

function twoMinute(d: CallDrive): boolean { return (d.quarter === 2 || d.quarter === 4) && d.clockS <= 120; }

// ---------------------------------------------------------------- one play through the reference resolver

const GAME_DAY = { freshness: 1, freshnessLongTerm: 1, conditioning: 50, playingHurt: [], knowledge: {}, snapsThisGame: 0, requiredAbsenceDowns: 0, ejected: false, unavailable: false };
const AVERAGE_ATTRIBUTES: Record<string, number> = Object.fromEntries(ATTRIBUTE_IDS.map((a) => [a, 50]));
function averagePlayer(id: number): SimPlayer {
  return {
    playerId: id, position: 'XX', jersey: id % 100, heightIn: 74, weightLb: 220, ageYears: 25, attributes: AVERAGE_ATTRIBUTES,
    tests: { fortyS: 4.6, tenSplitS: 1.6, threeConeS: null, shuttleS: null, verticalIn: null, broadIn: null, changeOfDirectionZ: 0 }, gameDay: GAME_DAY,
  } as SimPlayer;
}
function averageTeam(side: 0 | 1): SimTeam {
  const base = side === 0 ? 100 : 200;
  return { teamId: side + 1, side, players: Array.from({ length: 44 }, (_, i) => averagePlayer(base + i + 1)), depth: {}, teamDiscipline: { defCoverage: 1, postPlay: 1 } } as SimTeam;
}
const TEAMS: [SimTeam, SimTeam] = [averageTeam(0), averageTeam(1)];
const fielded = (base: number, roles: readonly string[]): FieldedPlayer[] => roles.map((role, i) => ({ playerId: base + i + 1, role }));
const OFFENSE_ROLES = ['QB', 'RB', 'X', 'Z', 'Y', 'H', 'LT', 'LG', 'C', 'RG', 'RT'];
const DEFENSE_ROLES = ['LE', 'DT', 'NT', 'RE', 'SAM', 'MIKE', 'WILL', 'LCB', 'RCB', 'FS', 'SS'];

interface PlayOutcome { readonly gainedYd: number; readonly liveS: number; readonly incomplete: boolean; readonly turnover: boolean }

function runPlay(w: LiveWorld, ruleSetId: string, d: CallDrive, call: Omit<OffenseCall, 'players'>): PlayOutcome {
  const rules = resolveRuleSet(ruleSetId);
  const geometry = field.fieldGeometry(rules);
  const ballX = xAtYardsToGoal(geometry, d.toGoal, 1);
  const seed = seedFromNumber(Math.floor(stream(w.seed, 'school.call', [d.play]).uniform() * 2 ** 31));
  const input = {
    situation: {
      gameId: 1, playNumber: d.play + 1, driveNumber: d.drive, playKind: 'scrimmage', period: d.quarter, overtime: false, clockTenths: Math.round(d.clockS * 10), clockStatus: 'running',
      playClockAtSnapTenths: 0, offense: 0, attackDir: 1, down: d.down, distanceYd: d.distance, goalToGo: d.distance >= d.toGoal, ballX, ballY: geometry.centreY,
      lineToGainX: xAtYardsToGoal(geometry, Math.max(0, d.toGoal - d.distance), 1), score: [Math.max(0, d.scoreDiff), Math.max(0, -d.scoreDiff)], timeoutsLeft: [3, 3],
      insideTwoMinute: twoMinute(d), untimedDown: false,
    },
    calls: {
      snapping: { ...call, players: fielded(100, OFFENSE_ROLES) },
      opposing: { unit: 'defense', callContentId: null, contentHash: null, packageId: null, frontId: null, coverageId: null, pressureId: null, coverageFamily: 'cover3', rushers: 4, boxCount: 7, players: fielded(211, DEFENSE_ROLES) },
    },
    teams: TEAMS, environment: NEUTRAL_ENVIRONMENT, geometry, streams: streamSource(seed), math: DMATH,
    rules, params: resolver.referenceParamTable(), options: { detail: 'summary' },
  } as unknown as PlayInput;
  const res = resolver.simulateReferencePlay(input);
  const dead = res.truth.events.find((e) => e.type === 'dead_ball');
  const liveS = res.liveDurationTenths / 10;
  if (!dead || dead.type !== 'dead_ball') return { gainedYd: 0, liveS, incomplete: false, turnover: false };
  if (dead.side === 1) return { gainedYd: 0, liveS, incomplete: false, turnover: true };
  if (dead.side === null) return { gainedYd: 0, liveS, incomplete: true, turnover: false };
  return { gainedYd: Math.round(d.toGoal - yardsToGoal(geometry, dead.spot.x, 1)), liveS, incomplete: false, turnover: false };
}

// ---------------------------------------------------------------- grading

/** Grades the rep, runs the play, moves the drive and records it. Null when the call is not on the sheet. */
export function answerSeatCall(w: LiveWorld, ruleSetId: string, teaching: TeachingRules, sheet: CallSheet | null, a: CallAnswer): CallReview | null {
  const card = seatCallCard(w, ruleSetId, teaching, sheet);
  if (!card || !sheet) return null;
  const box = sheet.boxes.find((b) => b.id === a.boxId);
  const entry = box?.entries.find((e) => e.id === a.entryId);
  if (!box || !entry || entry.call.unit !== 'offense') return null;
  const d = card.situation;
  const focus = focusBox(sheet, {
    down: d.down, distance: d.distance, toGoal: d.toGoal, twoMinute: twoMinute(d), lastPlayOfHalf: false, scoreDiff: d.scoreDiff, personnel: null, suddenChange: false, noHuddle: false,
  });
  const deadline = callDeadline(teaching, d.newDrive, entry.spokenTenths / 10);
  const seconds = Math.max(0, Math.round(a.seconds * 10) / 10);
  const rep: CallRep = { seconds, deadline, correctSection: focus.boxId === box.id };

  const out = runPlay(w, ruleSetId, d, entry.call as Omit<OffenseCall, 'players'>);
  const r = drillRules(ruleSetId, teaching);
  // Game clock: the play's live time, then, with the clock running, the play clock less the snap margin (as the kneel drill).
  let clockS = d.clockS - out.liveS - (out.incomplete ? 0 : Math.max(0, teaching.playClockS - param('snapMarginSeconds')));
  let quarter = d.quarter;
  let scoreDiff = d.scoreDiff;
  if (clockS <= 0) { quarter = quarter >= 4 ? 1 : quarter + 1; clockS = r.periodS; if (quarter === 1) scoreDiff = 0; }
  const toGoal = d.toGoal - out.gainedYd;
  let result: CallReview['result'];
  let next: CallDrive;
  const base = { ...d, play: d.play + 1, quarter, clockS: Math.round(clockS), scoreDiff };
  if (out.turnover) { result = 'turnover'; next = freshDrive(r, base); }
  else if (toGoal <= 0) { result = 'touchdown'; next = freshDrive(r, { ...base, scoreDiff: scoreDiff + 6 }); }
  else if (out.gainedYd >= d.distance) { result = 'gain'; next = { ...base, down: 1, distance: Math.min(10, toGoal), toGoal, newDrive: false }; }
  // Short of the line on third down: fourth down belongs to the kicking decision (I4), not this drill; a new drive.
  else if (d.down >= 3) { result = 'fourth_down'; next = freshDrive(r, base); }
  else { result = out.incomplete ? 'incomplete' : 'gain'; next = { ...base, down: (d.down + 1) as CallDrive['down'], distance: d.distance - out.gainedYd, toGoal, newDrive: false }; }

  const s = callStoreOf(w);
  const open = [...s.open, rep];
  const done = open.length >= param('callSpeedReps');
  const sum = done ? summarizeCallSession({ reps: open }) : null;
  const review: CallReview = {
    card, label: entry.label, seconds, deadline, late: isLate(rep), correctSection: rep.correctSection,
    sectionTitle: sheet.boxes.find((b) => b.id === focus.boxId)?.title ?? null, gainedYd: out.gainedYd, result,
    session: sum ? { median: sum.medianSeconds, worst: sum.worstSeconds, late: sum.late, correctShare: sum.correctSectionShare } : null,
  };
  const call: CallStore = { sessions: done ? [...s.sessions, { reps: open }] : s.sessions, open: done ? [] : open, drive: next, last: review };
  w.systemState.set(SCHOOL_KEY, { ...schoolStoreOf(w), call } satisfies SchoolStore);
  return review;
}
