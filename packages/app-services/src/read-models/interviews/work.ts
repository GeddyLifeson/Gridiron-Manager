// Graded interview work done in the room (S6.4.1, E2.4.3 segments 4 and 5). Every item has one right
// answer worked out exactly, never by a model (Marlon 2026-11-26 14:52: knowledge parts graded on
// correctness):
// - kneel: the school's kneel-down arithmetic (teaching/drills.ts `kneelOut`, N5.3.3 rule 1) over the
//   chair's own rule set, so the interview grades him with the same tool the job uses;
// - protection: is the quarterback hot? F5.1.2: an n-man protection blocks n rushers and is hot against
//   one more (glossary "Hot" Verified), so the answer is rushers > blockers;
// - shell: which shell a coverage family plays, from the school's A4 table (teaching/film.ts
//   SHELL_BY_FAMILY: cover-0, single-high Verified; two-high 2 of 3).
// - fourth: go for it or not on the head coach's board. The key is the engine's own odds (the measured
//   engine table, engine-chances.ts `tableChances`, tick resolver: the engine seat games run on) priced
//   by the win probability chart the staff adviser uses (models strength.chartCell) in the chart's neutral
//   state. Only cells outside the "coach's call" band are drawn: a close call has no single right answer
//   (N2.7.2), so it is never put on a sheet;
// - personnel: the two-digit grouping, backs then tight ends, receivers the rest of five (glossary
//   "Personnel grouping" Verified; starter sources frenz, kozora, rollins);
// - fit: did a one-gap lineman fit the gap his shade puts him in? Shades only, where the gap is the
//   alignment itself: 1 = A (shade on the center, "in an A gap"), 3 = B (outside shoulder of the guard,
//   "aiming at the B gap"), 5 = C (outside shade of the tackle), 7 = C (inside shoulder of the tight end),
//   9 = D (outside the tight end). Glossary rows 1-, 3-, 5-, 7-, 9-technique and A/B/C/D gap all Verified.
//   Head-up techniques (0, 2, 4, 6) can be two-gap and have no single answer, so they are never drawn;
// - install: the weekly install order, normal downs, then third down, then red zone, goal line and
//   two-minute (G5.3.1, Verified across three independent groups). Only pairs from different steps;
// - tendency: a tendency chart's arithmetic, did they pass on more than the stated share in a situation;
// - program: does a proposed offseason, camp or season plan stay inside the league's work rules (league
//   rules file, each value citing its fact row: offseason weeks, workouts a week, OTA days, padded
//   practices in camp and season, padded streak in camp);
// - roster: does a roster count fit the league's limits (offseason, season, game-day actives with or
//   without enough linemen, practice squad);
// - draft: is a prospect so many years out of high school eligible (college league file).
// Sheets are drawn on a keyed stream of the world seed (J13), the same sheet for the same chair. Tasks with
// no in-room sheet open the job's own screen instead. Still owed (no exact key without stored film truth):
// tagging and grading a real reel, evaluating real players on film.
import { DMATH, stream } from '@gm/engine-core';
import { strength } from '@gm/models';
import { league as leagueRules, resolveRuleSet } from '@gm/rules-data';
import type { RuleSet } from '@gm/schema';
import type { loop } from '@gm/world';
import { baselineWpModel } from '../../commands/game-calling/adviser.ts';
import { leagueChances } from '../../commands/game-calling/chances.ts';
import { tableChances } from '../../commands/game-calling/engine-chances.ts';
import { kneelOut, type KneelState, type Shell } from '../../teaching/drills.ts';
import { SHELL_BY_FAMILY } from '../../teaching/film.ts';
import { TWO_MINUTE_MARK_S, type TeachingRules } from '../../teaching/rules.ts';
import type { GradedItem } from './sit.ts';

type LiveWorld = loop.LiveWorld;

const STREAM_WORK = 'career.interview.work';

/** One game-management situation: his side leads, has the ball, the clock starts on the snap. Can he kneel it out? */
export interface KneelItem extends KneelState { readonly id: string; readonly kind: 'kneel' }

/** A protection count on the board: `blockers` stay in (5, 6 or 7), the defense rushes `rushers`. Is the quarterback hot? */
export interface ProtectionItem { readonly id: string; readonly kind: 'protection'; readonly blockers: 5 | 6 | 7; readonly rushers: number }

/** A coverage check: does this coverage family play this shell? */
export interface ShellItem { readonly id: string; readonly kind: 'shell'; readonly coverage: string; readonly shell: Shell }

/** Fourth down on the board, neutral game state: should the offense go for it? */
export interface FourthItem { readonly id: string; readonly kind: 'fourth'; readonly yardsToGoal: number; readonly distance: number }

/** A personnel check: the offense has `backs` backs and `tightEnds` tight ends. Is that `code` personnel? */
export interface PersonnelItem { readonly id: string; readonly kind: 'personnel'; readonly backs: number; readonly tightEnds: number; readonly code: string }

export type Technique = 1 | 3 | 5 | 7 | 9;
export type Gap = 'A' | 'B' | 'C' | 'D';
/** A snap to grade: a one-gap lineman aligned in a shade technique and fit `gap`. Did he do his job? */
export interface FitItem { readonly id: string; readonly kind: 'fit'; readonly technique: Technique; readonly gap: Gap }

export type InstallStep = 'first_second_down' | 'third_down' | 'red_zone' | 'goal_line' | 'two_minute';
/** The week's install: should `first` go in before `then`? */
export interface InstallItem { readonly id: string; readonly kind: 'install'; readonly first: InstallStep; readonly then: InstallStep }

export type TendencySituation = 'first_ten' | 'second_long' | 'second_short' | 'third_long' | 'third_short' | 'red_zone';
/** A tendency chart line: in a situation they ran `runs` and threw `passes`. Did they throw on more than `overPct` percent? */
export interface TendencyItem { readonly id: string; readonly kind: 'tendency'; readonly situation: TendencySituation; readonly runs: number; readonly passes: number; readonly overPct: number }

export type ProgramRule = 'work.offseason_weeks' | 'work.workouts_per_week' | 'work.ota_days' | 'work.camp_padded_practices_max' | 'work.camp_padded_streak_days' | 'work.season_padded_practices_max';
/** A plan line: `proposed` of what the rule counts. Inside the league's rules? */
export interface ProgramItem { readonly id: string; readonly kind: 'program'; readonly rule: ProgramRule; readonly proposed: number }

export type RosterRule = 'offseason' | 'season' | 'gameday' | 'practice_squad';
/** A roster count. Legal? Game day also names the offensive linemen active. */
export interface RosterItem { readonly id: string; readonly kind: 'roster'; readonly rule: RosterRule; readonly count: number; readonly linemen: number | null }

/** A prospect so many years out of high school: eligible for the draft? */
export interface DraftItem { readonly id: string; readonly kind: 'draft'; readonly yearsFromHighSchool: number }

export type WorkItem = KneelItem | ProtectionItem | ShellItem | FourthItem | PersonnelItem | FitItem | InstallItem | TendencyItem | ProgramItem | RosterItem | DraftItem;

/** What a sheet's keys read beyond the clock rules: the chair's game rule set and its league rules. */
export interface SheetContext {
  readonly ruleSet?: RuleSet | null;
  readonly league?: leagueRules.LeagueRules | null;
}

/** The sheet for one task. Every item is answered yes or no; his answers come back in item order. */
export interface WorkSheet { readonly taskId: string; readonly items: readonly WorkItem[] }

/** What each in-room sheet holds, in order. evaluate_players is chosen by the league's rules (`mixOf`). */
const MIX: Readonly<Record<string, readonly WorkItem['kind'][]>> = {
  game_management: ['kneel', 'kneel', 'kneel', 'kneel', 'kneel', 'kneel'],
  // E2.4.3 segment 4: a protection problem, a coverage check, a fourth-down decision.
  board_work: ['protection', 'protection', 'shell', 'shell', 'fourth', 'fourth'],
  // S6.4.1: the head coach's "what if" on the board: late-clock, pressure and coverage what-ifs.
  board_what_if: ['kneel', 'kneel', 'protection', 'protection', 'shell', 'shell'],
  // S6.4.1: tag a reel, what is on the field: the personnel and the shell.
  tag_reel: ['personnel', 'personnel', 'personnel', 'shell', 'shell', 'shell'],
  // E2.4.3: a tendency report reads the chart right.
  tendency_report: ['tendency', 'tendency', 'tendency', 'tendency', 'tendency', 'tendency'],
  // S6.4.1: teach an install (the week's order) and the technique behind it (the fits).
  teach_install: ['install', 'install', 'install', 'fit', 'fit', 'fit'],
  // S6.4.1: grade six snaps of a lineman: did he fit his gap?
  grade_snaps: ['fit', 'fit', 'fit', 'fit', 'fit', 'fit'],
  // S6.4.1: plan against an opponent: their tendencies, the pressure they bring, the shells they play.
  game_plan: ['tendency', 'tendency', 'protection', 'protection', 'shell', 'shell'],
  // S6.4.1: build the program inside the league's work rules.
  program_design: ['program', 'program', 'program', 'program', 'program', 'program'],
  evaluate_players: ['roster', 'roster', 'roster', 'roster', 'roster', 'roster'],
};
const DRAFT_MIX: readonly WorkItem['kind'][] = ['draft', 'draft', 'draft', 'draft', 'draft', 'draft'];

/** Tasks with an in-room sheet, and how many items each has. */
export const ROOM_TASKS: Readonly<Record<string, number>> = Object.fromEntries(Object.entries(MIX).map(([k, m]) => [k, m.length]));

const PROGRAM_RULES: readonly ProgramRule[] = ['work.offseason_weeks', 'work.workouts_per_week', 'work.ota_days', 'work.camp_padded_practices_max', 'work.camp_padded_streak_days', 'work.season_padded_practices_max'];
const ROSTER_KEYS = ['roster.offseason_limit', 'roster.active_inactive_limit', 'roster.active_limit', 'roster.active_limit_short_line', 'roster.active_min_linemen', 'roster.practice_squad_size'] as const;
const DRAFT_KEY = 'draft.min_years_from_high_school';

/** The kinds a task's sheet holds for this league, or null when the league has no rules for it. */
function mixOf(taskId: string, ctx: SheetContext): readonly WorkItem['kind'][] | null {
  const mix = MIX[taskId];
  if (!mix) return null;
  const lg = ctx.league ?? null;
  if (taskId === 'program_design') return lg && PROGRAM_RULES.every((k) => lg.has(k)) ? mix : null;
  if (taskId === 'evaluate_players') {
    if (lg && ROSTER_KEYS.every((k) => lg.has(k))) return mix;
    return lg?.has(DRAFT_KEY) ? DRAFT_MIX : null;
  }
  if (mix.includes('fourth') && !ctx.ruleSet) return null;
  return mix;
}

/** Gap of each shade technique for a one-gap lineman (header: glossary rows, all Verified). */
export const TECHNIQUE_GAP: Readonly<Record<Technique, Gap>> = { 1: 'A', 3: 'B', 5: 'C', 7: 'C', 9: 'D' };
const TECHNIQUES: readonly Technique[] = [1, 3, 5, 7, 9];
const GAPS: readonly Gap[] = ['A', 'B', 'C', 'D'];
/** The week's install order (G5.3.1 Verified): the step each block goes in. */
export const INSTALL_ORDER: Readonly<Record<InstallStep, number>> = { first_second_down: 0, third_down: 1, red_zone: 2, goal_line: 2, two_minute: 2 };
const INSTALL_STEPS = Object.keys(INSTALL_ORDER) as InstallStep[];
const SITUATIONS: readonly TendencySituation[] = ['first_ten', 'second_long', 'second_short', 'third_long', 'third_short', 'red_zone'];
const PERSONNEL_CODES: readonly string[] = ['00', '01', '02', '10', '11', '12', '13', '20', '21', '22', '23'];

/** The fourth-down price of one board cell: the engine's odds through the staff chart, neutral state. */
export function fourthCell(rs: RuleSet, yardsToGoal: number, distance: number): strength.ChartCell {
  const chances = tableChances(rs, 'tick', leagueChances(rs));
  const base = strength.neutralBase(rs.num('timeout.per_half'), 0, false);
  return strength.chartCell(baselineWpModel(), base, strength.chartRuleValues(rs), chances, yardsToGoal, distance, [], DMATH);
}

/** Draws before a board cell is given up on as too close (every one in the coach's-call band). */
const FOURTH_TRIES = 40;

/** Coverage families with a shell label, in a fixed order (draws index into it). */
export const SHEET_COVERAGES: readonly string[] = Object.keys(SHELL_BY_FAMILY).filter((k) => SHELL_BY_FAMILY[k] !== null).sort();
const SHELLS: readonly Shell[] = ['one_high', 'two_high', 'zero_high'];

/** True when a sheet needs the chair's rule set (it has clock items). */
export function needsRules(taskId: string): boolean {
  return (MIX[taskId] ?? []).includes('kneel');
}

/** The chair's game rule set and league rules, or nulls when the team plays in no competition. */
export function chairContext(world: LiveWorld, teamId: number): SheetContext {
  const comp = world.competitions.find((c) => c.teamIds.includes(teamId));
  if (!comp) return { ruleSet: null, league: null };
  const lid = comp.leagueRulesId;
  return { ruleSet: resolveRuleSet(comp.ruleSetId), league: lid && leagueRules.LEAGUE_FILES[lid] ? leagueRules.resolveLeagueRules(lid) : null };
}

export function teachingRulesOf(rs: Pick<RuleSet, 'num' | 'bool'>): TeachingRules {
  const radioAllowed = rs.bool('comm.c2p_allowed');
  return {
    playClockS: rs.num('clock.play_clock_s'),
    playClockAfterStoppageS: rs.num('clock.play_clock_after_stoppage_s'),
    twoMinuteStop: rs.bool('clock.two_minute_timeout'),
    twoMinuteMarkS: TWO_MINUTE_MARK_S,
    timeoutsPerHalf: rs.num('timeout.per_half'),
    radioAllowed,
    radioCutoffS: radioAllowed ? rs.num('comm.c2p_cutoff_seconds') : 0,
  };
}

/** The rule set of the competition a team plays in, or null. */
export function chairRules(world: LiveWorld, teamId: number): TeachingRules | null {
  const comp = world.competitions.find((c) => c.teamIds.includes(teamId));
  if (!comp) return null;
  return teachingRulesOf(resolveRuleSet(comp.ruleSetId));
}

/**
 * The kneel sheet for one chair: `n` situations, clock 0:20 to 2:40, any down, the opponent's timeouts
 * up to the half's allowance. Past two minutes is set from the clock (a reading above the mark has not
 * crossed it yet).
 */
export function kneelSheet(world: LiveWorld, seatId: number, season: number, rules: TeachingRules, n = 6): Omit<WorkSheet, 'items'> & { readonly items: readonly KneelItem[] } {
  const rng = stream(world.seed, STREAM_WORK, [seatId, season]);
  const items: KneelItem[] = [];
  for (let i = 0; i < n; i++) {
    const clockS = 20 + Math.floor(rng.uniform() * 141);
    const down = (1 + Math.floor(rng.uniform() * 4)) as 1 | 2 | 3 | 4;
    const opponentTimeouts = Math.floor(rng.uniform() * (rules.timeoutsPerHalf + 1));
    items.push({ id: `kneel.${i + 1}`, kind: 'kneel', clockS, down, opponentTimeouts, pastTwoMinute: clockS <= rules.twoMinuteMarkS });
  }
  return { taskId: 'game_management', items };
}

/**
 * The in-room sheet for one task of one chair, or null when the task has none (or needs rules the chair's
 * competition does not have). game_management keeps its own stream key so its sheet never changes.
 */
export function workSheet(world: LiveWorld, taskId: string, seatId: number, season: number, rules: TeachingRules | null, ctx: SheetContext = {}): WorkSheet | null {
  const mix = mixOf(taskId, ctx);
  if (!mix || (rules === null && needsRules(taskId))) return null;
  if (taskId === 'game_management') return kneelSheet(world, seatId, season, rules!, mix.length);
  const rng = stream(world.seed, STREAM_WORK, [seatId, season, taskId]);
  const pick = (n: number): number => Math.min(n - 1, Math.floor(rng.uniform() * n));
  const coin = (): boolean => rng.uniform() < 0.5;
  const lg = ctx.league ?? null;
  const items: WorkItem[] = [];
  mix.forEach((kind, i) => {
    const id = `${kind}.${i + 1}`;
    if (kind === 'kneel') {
      const clockS = 20 + Math.floor(rng.uniform() * 141);
      const down = (1 + pick(4)) as 1 | 2 | 3 | 4;
      const opponentTimeouts = pick(rules!.timeoutsPerHalf + 1);
      items.push({ id, kind, clockS, down, opponentTimeouts, pastTwoMinute: clockS <= rules!.twoMinuteMarkS });
    } else if (kind === 'protection') items.push({ id, kind, blockers: (5 + pick(3)) as 5 | 6 | 7, rushers: 3 + pick(5) });
    else if (kind === 'shell') items.push({ id, kind, coverage: SHEET_COVERAGES[pick(SHEET_COVERAGES.length)]!, shell: SHELLS[pick(SHELLS.length)]! });
    else if (kind === 'fourth') {
      // A real board spot: own 20 to the goal line, 1 to 10 to go. Close calls are drawn again.
      const rs = ctx.ruleSet!;
      const field = rs.num('field.goal_to_goal_yd');
      for (let t = 0; t < FOURTH_TRIES; t++) {
        const yardsToGoal = 1 + pick(field - 20);
        const distance = 1 + pick(Math.min(10, yardsToGoal));
        if (fourthCell(rs, yardsToGoal, distance).coachsCall && t < FOURTH_TRIES - 1) continue;
        items.push({ id, kind, yardsToGoal, distance });
        break;
      }
    } else if (kind === 'personnel') {
      const backs = pick(3), tightEnds = pick(4);
      const truth = `${backs}${tightEnds}`;
      const others = PERSONNEL_CODES.filter((c) => c !== truth);
      items.push({ id, kind, backs, tightEnds, code: coin() ? truth : others[pick(others.length)]! });
    } else if (kind === 'fit') {
      const technique = TECHNIQUES[pick(TECHNIQUES.length)]!;
      items.push({ id, kind, technique, gap: coin() ? TECHNIQUE_GAP[technique] : GAPS[pick(GAPS.length)]! });
    } else if (kind === 'install') {
      let first = INSTALL_STEPS[pick(INSTALL_STEPS.length)]!, then = INSTALL_STEPS[pick(INSTALL_STEPS.length)]!;
      while (INSTALL_ORDER[first] === INSTALL_ORDER[then]) then = INSTALL_STEPS[pick(INSTALL_STEPS.length)]!;
      if (coin()) [first, then] = [then, first];
      items.push({ id, kind, first, then });
    } else if (kind === 'tendency') {
      const n = 10 + pick(31);
      const passes = pick(n + 1);
      // Thresholds a staff states on a chart; equal shares are drawn again (never a tie on the line).
      let overPct = 40 + 10 * pick(5);
      if (passes * 100 === overPct * n) overPct += 5;
      items.push({ id, kind, situation: SITUATIONS[pick(SITUATIONS.length)]!, runs: n - passes, passes, overPct });
    } else if (kind === 'program') {
      const rule = PROGRAM_RULES[pick(PROGRAM_RULES.length)]!;
      const limit = lg!.num(rule);
      items.push({ id, kind, rule, proposed: Math.max(1, limit - 2 + pick(5)) });
    } else if (kind === 'roster') {
      const rule: RosterRule = (['offseason', 'season', 'gameday', 'practice_squad'] as const)[pick(4)]!;
      const limit = lg!.num(rule === 'offseason' ? 'roster.offseason_limit' : rule === 'season' ? 'roster.active_inactive_limit' : rule === 'gameday' ? 'roster.active_limit' : 'roster.practice_squad_size');
      const linemen = rule === 'gameday' ? lg!.num('roster.active_min_linemen') - 1 + pick(3) : null;
      items.push({ id, kind, rule, count: limit - 2 + pick(5), linemen });
    } else {
      items.push({ id, kind: 'draft', yearsFromHighSchool: 1 + pick(4) });
    }
  });
  return { taskId, items };
}

/** The right answer to one item (exact arithmetic, table, rule or the engine's odds, never a model of a person). */
export function itemKey(x: WorkItem, rules: TeachingRules | null, ctx: SheetContext = {}): boolean {
  const lg = (): leagueRules.LeagueRules => { if (!ctx.league) throw new Error('a rules item needs the chair league rules'); return ctx.league; };
  switch (x.kind) {
    case 'protection': return x.rushers > x.blockers;
    case 'shell': return SHELL_BY_FAMILY[x.coverage] === x.shell;
    case 'fourth': {
      if (!ctx.ruleSet) throw new Error('a fourth-down item needs the chair rule set');
      return fourthCell(ctx.ruleSet, x.yardsToGoal, x.distance).model === 'go';
    }
    case 'personnel': return x.code === `${x.backs}${x.tightEnds}`;
    case 'fit': return TECHNIQUE_GAP[x.technique] === x.gap;
    case 'install': return INSTALL_ORDER[x.first] < INSTALL_ORDER[x.then];
    case 'tendency': return x.passes * 100 > x.overPct * (x.runs + x.passes);
    case 'program': return x.proposed <= lg().num(x.rule);
    case 'roster': {
      const l = lg();
      if (x.rule === 'offseason') return x.count <= l.num('roster.offseason_limit');
      if (x.rule === 'season') return x.count <= l.num('roster.active_inactive_limit');
      if (x.rule === 'practice_squad') return x.count <= l.num('roster.practice_squad_size');
      const full = (x.linemen ?? 0) >= l.num('roster.active_min_linemen');
      return x.count <= l.num(full ? 'roster.active_limit' : 'roster.active_limit_short_line');
    }
    case 'draft': return x.yearsFromHighSchool >= lg().num(DRAFT_KEY);
    case 'kneel':
      if (rules === null) throw new Error('a clock item needs the chair rule set');
      return kneelOut(x, rules).canKneelOut;
  }
}

/** The right answer to each item. */
export function sheetKey(sheet: WorkSheet, rules: TeachingRules | null, ctx: SheetContext = {}): readonly boolean[] {
  return sheet.items.map((x) => itemKey(x, rules, ctx));
}

/** His answers marked against the key; an unanswered item is wrong. */
export function markSheet(sheet: WorkSheet, rules: TeachingRules | null, answers: readonly (boolean | null)[], ctx: SheetContext = {}): GradedItem[] {
  const key = sheetKey(sheet, rules, ctx);
  return key.map((k, i) => ({ correct: answers[i] === k }));
}
