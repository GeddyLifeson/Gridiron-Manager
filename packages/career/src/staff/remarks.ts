// The weight of his word (plans/head-coach-nuance.md item 6; proposed leaf E7.3.3, bible amendment MA-84).
//
// Brian Billick: "If you suggest something to someone, all of a sudden, you look up and it's done."
// "Everyone wants to please the head coach, so you really have to be careful about what you're asking for."
// (NFL.com, Conor Orr, about 2017; fact status in the plan's sources table.)
//
// A remark the head coach makes in a meeting is heard by everyone in the room. Each listener may act on it
// (unasked staff work: hours spent that nobody planned, E7.3.1), may pass it on inside the building (a rumour:
// "he asked about the backup, so there is a quarterback competition"), and may carry it outside (a leak,
// L4.4.3 and L6.3). How often depends on the listener's eagerness to please, which is derived from his needs
// and his record toward the head coach (never stored, L4.4.3 acceptance), on what was said, on where it was
// said, and on how it was worded. Careful wording ("just curious, nothing changes") is the head coach's only
// tool: it costs him nothing but attention, and it should measurably cut unintended hours and leaks.
//
// A directive is meant to be acted on, so its hours count as intended work, not unasked work.
//
// Pure core: the caller passes uniform draws from its engine-core stream (scope: remark, listener). Each
// listener takes exactly three draws, in the order act, spread, leak, whatever the outcome, so adding a branch
// never shifts the draws of the next listener.
import { clamp, param } from './params.ts';
import type { NeedWeights, RelationRecord } from './record.ts';
import type { TaskLoad } from './manage.ts';

/** What kind of remark it was. */
export type RemarkKind = 'question' | 'praise' | 'doubt' | 'idea' | 'directive';

/** How it was worded. `careful` frames it ("just curious, nothing changes"); `closed` says so outright and asks it stay in the room. */
export type RemarkWording = 'offhand' | 'careful' | 'closed';

/** Where it was said: the larger the room, the more ears. */
export type RemarkSetting = 'one_on_one' | 'staff_meeting' | 'team_meeting';

export interface HeadCoachRemark {
  readonly kind: RemarkKind;
  /** What it was about: a player, a staff member, a scheme or a task (free id, carried into the outputs). */
  readonly subject: string;
  readonly wording: RemarkWording;
  readonly setting: RemarkSetting;
  /** True when it touches someone's job: a starter, a staff member's role, a contract (L6.3 stories). */
  readonly sensitive: boolean;
}

export interface RemarkListener {
  readonly personId: number;
  readonly record: RelationRecord;
  /** His need weights (L4.3.1); credit and advancement drive the wish to please. Players pass a zero map. */
  readonly needs: NeedWeights;
  /** Leak base from his ties outside (reporters, agents, the front office, L6.1.1), in percent per incident. */
  readonly leakBasePercent: number;
  /** True when he can act on staff work (a staff member). Players can spread and leak but not do staff work. */
  readonly staff: boolean;
}

export interface RemarkListenerOutcome {
  readonly personId: number;
  /** He did work nobody asked for (or, for a directive, the work that was asked). */
  readonly acted: boolean;
  /** Hours spent acting on it. */
  readonly hours: number;
  /** True when the hours were not asked for. */
  readonly unasked: boolean;
  /** He passed it on inside the building. */
  readonly spread: boolean;
  /** He carried it outside (L6.3 story with a staff source). */
  readonly leaked: boolean;
}

export interface RemarkResult {
  readonly remark: HeadCoachRemark;
  readonly outcomes: readonly RemarkListenerOutcome[];
  readonly unaskedHours: number;
  readonly intendedHours: number;
  /** A rumour about the subject is loose inside the building (for people/memory and the room's mood). */
  readonly rumour: boolean;
  readonly leaks: number;
}

/**
 * Eagerness to please the head coach, 0 to 1. Billick's "everyone wants to please the head coach" sets a high
 * base; the credit and advancement needs and respect for the head coach raise it; low trust lowers it.
 */
export function remarkEagerness(l: RemarkListener): number {
  const needs = param('remark.needCredit') * clamp(l.needs.credit, 0, 1) + param('remark.needAdvancement') * clamp(l.needs.advancement, 0, 1);
  const respect = param('remark.respectSlope') * (clamp(l.record.respect, 0, 100) - 50) / 50;
  const trust = param('remark.trustSlope') * (clamp(l.record.trust, 0, 100) - 50) / 50;
  return clamp(param('remark.eagerBase') + needs + respect + trust, 0, 1);
}

const ACT_BASE: Readonly<Record<RemarkKind, string>> = {
  question: 'remark.actQuestion', praise: 'remark.actPraise', doubt: 'remark.actDoubt', idea: 'remark.actIdea', directive: 'remark.actDirective',
};
const ACT_HOURS: Readonly<Record<RemarkKind, string>> = {
  question: 'remark.hoursQuestion', praise: 'remark.hoursPraise', doubt: 'remark.hoursDoubt', idea: 'remark.hoursIdea', directive: 'remark.hoursDirective',
};
const WORDING_ACT: Readonly<Record<RemarkWording, string>> = { offhand: 'remark.wordOffhand', careful: 'remark.wordCarefulAct', closed: 'remark.wordClosedAct' };
const WORDING_SPREAD: Readonly<Record<RemarkWording, string>> = { offhand: 'remark.wordOffhand', careful: 'remark.wordCarefulSpread', closed: 'remark.wordClosedSpread' };
const SETTING_SPREAD: Readonly<Record<RemarkSetting, string>> = { one_on_one: 'remark.spreadOneOnOne', staff_meeting: 'remark.spreadStaff', team_meeting: 'remark.spreadTeam' };

/** Chance one listener acts on the remark. A directive is followed whatever the wording: wording only shapes unasked work. */
export function remarkActChance(r: HeadCoachRemark, l: RemarkListener): number {
  if (!l.staff) return 0;
  if (r.kind === 'directive') return clamp(param('remark.actDirective'), 0, 1);
  return clamp(param(ACT_BASE[r.kind]) * remarkEagerness(l) * param(WORDING_ACT[r.wording]), 0, 1);
}

/** Chance he passes it on inside the building. Sensitive subjects travel further; a closed remark travels least. */
export function remarkSpreadChance(r: HeadCoachRemark): number {
  const base = param('remark.spreadBase') * param(SETTING_SPREAD[r.setting]) * param(WORDING_SPREAD[r.wording]);
  return clamp(r.sensitive ? base * param('remark.sensitiveSpread') : base, 0, 1);
}

/**
 * Chance he carries it outside: his leak base plus the L4.4.3 trust slope (low trust leaks more), scaled by
 * wording and only for sensitive remarks at full weight (a story needs a job at stake, L6.3).
 */
export function remarkLeakChance(r: HeadCoachRemark, l: RemarkListener): number {
  const pct = clamp(l.leakBasePercent + param('remark.leakTrustSlope') * (50 - clamp(l.record.trust, 0, 100)), param('remark.leakMin'), param('remark.leakMax'));
  const word = r.wording === 'offhand' ? 1 : r.wording === 'careful' ? param('remark.wordCarefulLeak') : param('remark.wordClosedLeak');
  const subject = r.sensitive ? 1 : param('remark.plainLeak');
  return clamp((pct / 100) * word * subject, 0, 1);
}

/**
 * Play one remark through the room. `draw` returns a uniform in [0, 1); three draws per listener, in order.
 */
export function hearRemark(r: HeadCoachRemark, listeners: readonly RemarkListener[], draw: () => number): RemarkResult {
  const outcomes: RemarkListenerOutcome[] = [];
  let unaskedHours = 0;
  let intendedHours = 0;
  let leaks = 0;
  let rumour = false;
  const spreadP = remarkSpreadChance(r);
  for (const l of listeners) {
    const uAct = draw();
    const uSpread = draw();
    const uLeak = draw();
    const acted = uAct < remarkActChance(r, l);
    const hours = acted ? param(ACT_HOURS[r.kind]) : 0;
    const unasked = acted && r.kind !== 'directive';
    const spread = uSpread < spreadP;
    const leaked = uLeak < remarkLeakChance(r, l);
    if (unasked) unaskedHours += hours;
    else intendedHours += hours;
    if (spread) rumour = true;
    if (leaked) leaks++;
    outcomes.push({ personId: l.personId, acted, hours, unasked, spread, leaked });
  }
  return { remark: r, outcomes, unaskedHours, intendedHours, rumour, leaks };
}

/**
 * The work a remark set moving, as task loads for the week's hour budget (L4.3.5 `coverTasks`). Unasked work
 * is listed first in the caller's order only if he puts it there; by default it goes after planned tasks, so
 * planned work is thinned only when staff choose the boss's remark over it (the caller decides the order).
 */
export function remarkTaskLoads(res: RemarkResult): readonly TaskLoad[] {
  return res.outcomes.filter((o) => o.acted && o.hours > 0).map((o) => ({ task: `${o.unasked ? 'unasked' : 'asked'}:${res.remark.subject}`, ownerPersonId: o.personId, hours: o.hours }));
}
