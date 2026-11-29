// The engine's own last-down chances (I5.1.2 "the true engine values"; thread "Use engine odds for fourth-down
// advice"): conversion by down and yards to go, field goals by kick distance, and where a punt leaves the receiving
// team, all counted from simulated play-by-play rows. The staff adviser reads the resulting table as the truth of a
// game, because the outcomes it judges come from the same engine (the league table stays the decision book).
import type { PlayByPlayRow } from '@gm/schema';
import { isCountedScrimmage, isPassOrRun, yardsToGoInt } from './measures.ts';

/** Yards-to-go bands, inclusive upper bounds; the public bands of the conversion facts (1, 2, 3, 4-5, 6-7, 8-10, 11+). */
export const TO_GO_BANDS: readonly number[] = [1, 2, 3, 5, 7, 10, Infinity];
/** Kick distance bands (line of scrimmage plus 17), inclusive upper bounds; the pro fact bands. */
export const KICK_BANDS: readonly number[] = [29, 39, 44, 49, 54, Infinity];
/** Punt line bands, yards to the goal at the snap, inclusive upper bounds. */
export const PUNT_BANDS: readonly number[] = [49, 59, 69, 79, 89, Infinity];

export interface Tally { n: number; hits: number }
export interface Mean { n: number; sum: number }

export interface ChanceCounts {
  readonly games: number;
  /** [band] for third downs and fourth downs, run and pass snaps (kneels and spikes out). */
  readonly third: Tally[];
  readonly fourth: Tally[];
  /** [band] field goal tries made. */
  readonly fieldGoal: Tally[];
  /** [band] where the receiving team's next snap is, yards from its own goal (the chart's "end"). */
  readonly puntEnd: Mean[];
  readonly kickTry: Tally;
  readonly twoPoint: Tally;
}

const bandOf = (bands: readonly number[], v: number): number => bands.findIndex((u) => v <= u);
const tallies = (k: number): Tally[] => Array.from({ length: k }, () => ({ n: 0, hits: 0 }));

export function emptyCounts(): ChanceCounts {
  return {
    games: 0, third: tallies(TO_GO_BANDS.length), fourth: tallies(TO_GO_BANDS.length), fieldGoal: tallies(KICK_BANDS.length),
    puntEnd: Array.from({ length: PUNT_BANDS.length }, () => ({ n: 0, sum: 0 })), kickTry: { n: 0, hits: 0 }, twoPoint: { n: 0, hits: 0 },
  };
}

const addT = (a: readonly Tally[], b: readonly Tally[]): Tally[] => a.map((t, i) => ({ n: t.n + b[i]!.n, hits: t.hits + b[i]!.hits }));

/** Sum of two count sets (parallel ranges of one batch). */
export function mergeCounts(a: ChanceCounts, b: ChanceCounts): ChanceCounts {
  return {
    games: a.games + b.games, third: addT(a.third, b.third), fourth: addT(a.fourth, b.fourth), fieldGoal: addT(a.fieldGoal, b.fieldGoal),
    puntEnd: a.puntEnd.map((m, i) => ({ n: m.n + b.puntEnd[i]!.n, sum: m.sum + b.puntEnd[i]!.sum })),
    kickTry: addT([a.kickTry], [b.kickTry])[0]!, twoPoint: addT([a.twoPoint], [b.twoPoint])[0]!,
  };
}

const converted = (r: PlayByPlayRow): boolean => r.firstDown || (r.touchdown && !r.interception && !r.fumbleLost);

/** Adds one game's rows (in play order) to the counts; with `offense`, only that side's snaps, kicks and punts. */
export function countGame(c: ChanceCounts, rows: readonly PlayByPlayRow[], offense?: 0 | 1): void {
  (c as { games: number }).games++;
  rows.forEach((r, i) => {
    if (offense !== undefined && r.offense !== offense) return;
    if (r.playKind === 'try' && !r.noPlay) {
      const t = r.kickKind === 'try_kick' ? c.kickTry : r.kickKind === null ? c.twoPoint : null;
      if (t) { t.n++; if (r.resultType === 'try_good') t.hits++; }
      return;
    }
    if (!isCountedScrimmage(r)) return;
    if (isPassOrRun(r) && (r.down === 3 || r.down === 4)) {
      const y = yardsToGoInt(r);
      if (y === null) return;
      const t = (r.down === 3 ? c.third : c.fourth)[bandOf(TO_GO_BANDS, y)]!;
      t.n++; if (converted(r)) t.hits++;
      return;
    }
    if (r.kickKind === 'field_goal' && r.kickDistanceYd !== null) {
      const t = c.fieldGoal[bandOf(KICK_BANDS, r.kickDistanceYd)]!;
      t.n++; if (r.resultType === 'field_goal_good') t.hits++;
      return;
    }
    if (r.kickKind === 'punt') {
      // The receiving team's next scrimmage snap; a return touchdown ends at the punting team's goal (0), a muff the
      // punting team recovers is left out (the next snap is the punting team's own).
      const next = rows.slice(i + 1).find((x) => x.playKind === 'scrimmage' || x.playKind === 'try');
      if (!next || next.period !== r.period && next.period !== r.period + 1) return;
      if (next.offense === r.offense && next.playKind === 'scrimmage') return;
      const end = next.playKind === 'try' ? (next.offense === r.offense ? null : 0) : next.ballOnYd;
      if (end === null) return;
      const m = c.puntEnd[bandOf(PUNT_BANDS, r.yardsToGoalYd)]!;
      m.n++; m.sum += end;
    }
  });
}

export interface ChanceTable {
  readonly games: number;
  readonly toGoBands: readonly number[];
  readonly kickBands: readonly number[];
  readonly puntBands: readonly number[];
  /** [band] share and count. */
  readonly third: readonly (readonly [number, number])[];
  readonly fourth: readonly (readonly [number, number])[];
  readonly fieldGoal: readonly (readonly [number, number])[];
  /** [band] mean receiving-team snap, yards from its own goal, and count. */
  readonly puntEnd: readonly (readonly [number, number])[];
  readonly kickTry: readonly [number, number];
  readonly twoPoint: readonly [number, number];
}

const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;
const share = (t: Tally): readonly [number, number] => [t.n ? r4(t.hits / t.n) : NaN, t.n];

export function tableOf(c: ChanceCounts): ChanceTable {
  return {
    games: c.games, toGoBands: TO_GO_BANDS, kickBands: KICK_BANDS, puntBands: PUNT_BANDS,
    third: c.third.map(share), fourth: c.fourth.map(share), fieldGoal: c.fieldGoal.map(share),
    puntEnd: c.puntEnd.map((m) => [m.n ? Math.round((m.sum / m.n) * 10) / 10 : NaN, m.n] as const),
    kickTry: share(c.kickTry), twoPoint: share(c.twoPoint),
  };
}
