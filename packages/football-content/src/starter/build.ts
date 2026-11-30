// Builders for authored slots (data only) and the loader that turns a slot into the contract's Assignment.
import type { Action, Assignment, Condition, WhenClause } from '@gm/schema';
import type { Arg, Clause, Pt, Slot } from './types.ts';

export const test = (name: string, args: Record<string, Arg> = {}): Condition => ({ op: 'test', name, args });
export const all = (...of: Condition[]): Condition => ({ op: 'all', of });
export const not = (of: Condition): Condition => ({ op: 'not', of });
export const act = (name: string, args: Record<string, Arg> = {}): Action => ({ name, args });
export const clause = (text: string, when: Condition, then: Action[], guard?: Condition): Clause => (guard === undefined ? { when, then, text } : { when, guard, then, text });

export const through = (px: number, py: number, landmark?: string): Pt => (landmark === undefined ? { px, py } : { px, py, landmark });
export const cut = (px: number, py: number, landmark?: string): Pt => (landmark === undefined ? { px, py, kind: 'cut' } : { px, py, kind: 'cut', landmark });
export const settle = (px: number, py: number): Pt => ({ px, py, kind: 'settle' });

/** Authored lateral is right-positive; the play frame is left-positive. No negative zero. */
const flip = (py: number): number => (py === 0 ? 0 : -py);
const point = (p: Pt): Assignment['behavior']['path'][number] => ({ px: p.px, py: flip(p.py), kind: p.kind ?? 'through', landmark: p.landmark ?? null });
const when = (c: Clause): WhenClause => ({ when: c.when, guard: c.guard ?? null, then: [...c.then], text: c.text });

/**
 * F10.1.4 run support: a deep safety is the alley or extra fitter in every two-high and one-high shell (the free safety
 * from the middle in Cover 3, both safeties in quarters, late from depth in Cover 2). A safety whose call gives him no
 * run rule of his own comes downhill on a run read, staying in his deep behaviour so a thrown ball still sends him to
 * it. How late he comes is his read (J3.2.2) from depth. Before this deep safeties backpedalled on every run and the
 * runs that got past the front went 20 yards.
 */
const SAFETY_ROLES = new Set(['FS', 'SS']);
const readsRun = (c: Condition): boolean => c.op === 'test' ? c.name === 'read' && c.args['kind'] === 'run' : c.op === 'not' ? false : c.of.some(readsRun);
const SAFETY_RUN_SUPPORT: Clause = clause('Run read: come down and fit the alley from depth', test('read', { kind: 'run', dir: 'any' }), [act('pursue', { angle: 'intercept' })]);
/**
 * F8.4.2: a safety in a two-high zone reads the tight end or tackle and fills the alley late; quarters safeties trigger
 * fast (the corners hold the deep outside). "Late" is taken as not before 1.2 s after the snap (design value,
 * Assumption): filling on his first run read, two-high safeties met backs at 5 to 9 yards and runs of 10+ were 8.3% of
 * carries against 10 to 12% real (nflverse); at 1.2 s they are 10.7% (pro, 32 games).
 */
export const LATE_FILL_S = 1.2;
const SAFETY_LATE_SUPPORT: Clause = clause('Run read: read through the tackle, then fill the alley late', all(test('read', { kind: 'run', dir: 'any' }), test('timeGt', { s: LATE_FILL_S })), [act('pursue', { angle: 'intercept' })]);
/**
 * F7.1 play action: a safety the fake brought down gets back to his deep landmark once his read turns to pass. A fired
 * action holds until another rule fires (J3.6), so without this the run-support pursuit went on at the quarterback
 * holding the ball, and deep safeties were the sackers in half of the play-action sacks (16 to 31% of play-action
 * dropbacks against 5.6 to 6.5% real, FTN charting 2023 and 2024 via nflverse).
 */
const SAFETY_PASS_BACK: Clause = clause('Pass read after the fake: back to my deep landmark', all(test('read', { kind: 'pass', dir: 'any' }), not(test('read', { kind: 'run', dir: 'any' }))), [act('runPath')]);
function withRunSupport(s: Slot): readonly Clause[] {
  const rules = s.rules ?? [];
  if (s.behavior !== 'deepZone' || !SAFETY_ROLES.has(s.role) || rules.some((r) => readsRun(r.when))) return rules;
  const quarters = String(s.params?.['zone'] ?? '').toLowerCase().includes('quarter');
  return [...rules, quarters ? SAFETY_RUN_SUPPORT : SAFETY_LATE_SUPPORT, SAFETY_PASS_BACK];
}

export function toAssignment(s: Slot): Assignment {
  return {
    role: s.role,
    behavior: { type: s.behavior, params: { ...(s.params ?? {}) }, path: (s.path ?? []).map(point) },
    preSnap: {
      align: { px: s.at[0], py: flip(s.at[1]), rule: s.rule ?? null },
      onLine: s.onLine ?? false,
      stance: s.stance ?? '',
      motion: (s.motion ?? []).map(point),
    },
    rules: withRunSupport(s).map(when),
    keys: [...(s.keys ?? [])],
    gaze: s.gaze ?? '',
    technique: { ...(s.technique ?? {}) },
    conceptId: s.concept,
    teachingLoad: s.load ?? 1,
    calls: [...(s.calls ?? [])],
  };
}

/** Jersey numbers the legality checks need for each offensive role (B2.3.1 bands; fixtures, not rule data). */
export const JERSEYS: Readonly<Record<string, number>> = {
  Q: 12, LT: 72, LG: 66, C: 62, RG: 64, RT: 76, X: 11, Z: 14, Y: 85, H: 83, F: 44, R: 26,
};
