// The truth record of a staff week built from real film (S3.3.1 to S3.4.5 inputs: "opponent game film and its
// truth record"). The season's film archive keeps every game's true calls; this file turns those plays into the
// tasks the ladder grades: tag rows for a breakdown, the opponent's most-used looks for scout cards, the
// opponent's true tendencies for a report, the team's own tendencies for a self-scout. Duties the film does not
// cover (practice charts, signals, practice video, snap-by-snap assignment truth) come from the fallback source.
//
// `FilmPlay` is a structural subset of the tendency store's charted play (models `ChartedPlay`), so the career
// package reads film rows without importing models (P1.2.1). Pure: no clock, no platform random (P1.1.1).
import type { DutyDef } from './duties.ts';
import type { FieldRow, SnapMark, TrueTendency } from './grading.ts';
import type { DutyTask, TruthSource } from './perform.ts';
import { param } from './params.ts';

export type FilmSide = 'offense' | 'defense';

/** The fields of one archived play the staff week reads (a subset of models `ChartedPlay`). */
export interface FilmPlay {
  readonly ref: string;
  readonly gameId: number;
  readonly side: FilmSide;
  readonly down: number;
  readonly distanceYd: number;
  readonly yardsToGoalYd: number;
  readonly hash: string;
  readonly personnel: string;
  readonly formation: string | null;
  readonly motion: string | null;
  readonly playKind: string | null;
  readonly concept: string | null;
  readonly protection: string | null;
  readonly front: string | null;
  readonly rushers: number | null;
  readonly coverageFamily: string | null;
  readonly pressureDesign: string | null;
  readonly yards: number;
  readonly success: boolean | null;
  readonly forced: boolean;
  readonly lookOnly: boolean;
}

export interface FilmWeek {
  /** The coming opponent's plays in the games assigned for breakdown (H2.1.1: the last few). */
  readonly opponentRecent: readonly FilmPlay[];
  /** Every archived play of the coming opponent this season: the closest the archive comes to his true call rules (S3.4.1). */
  readonly opponentAll: readonly FilmPlay[];
  /** The team's own plays in its recent games (S3.4.2 self-scout window). */
  readonly ownRecent: readonly FilmPlay[];
  /** The team's own plays in its last game (S3.4.5 install sheets, S3.5.3 snaps). */
  readonly ownLast: readonly FilmPlay[];
}

/** S3.3.1 distance bands (module values, Assumption: H2 tables use short, medium and long). */
export function distanceBand(yd: number): 'short' | 'medium' | 'long' {
  return yd <= param('film.shortMaxYd') ? 'short' : yd <= param('film.mediumMaxYd') ? 'medium' : 'long';
}

/** Field zone by yards to the goal: red zone inside the 20, own territory past midfield. */
export function fieldZone(yardsToGoal: number): 'own' | 'middle' | 'red' {
  return yardsToGoal <= param('film.redZoneYd') ? 'red' : yardsToGoal > 50 ? 'own' : 'middle';
}

const RUN_KINDS: ReadonlySet<string> = new Set(['run', 'draw', 'qb_run']);
export const runPass = (p: FilmPlay): 'run' | 'pass' => (p.playKind !== null && RUN_KINDS.has(p.playKind) ? 'run' : 'pass');
const pressureOf = (p: FilmPlay): string => p.pressureDesign ?? ((p.rushers ?? 4) >= 5 ? 'five_plus' : 'none');
const resultOf = (p: FilmPlay): string => (p.success === null ? 'none' : p.success ? 'success' : 'fail');
const v = (s: string | null): string => s ?? 'none';

/** Plays a tagger tags: kneels, spikes and plays wiped out before the snap are left out (H2.1.2 edge cases). */
export const taggable = (plays: readonly FilmPlay[]): FilmPlay[] => plays.filter((p) => !p.forced && !p.lookOnly);

/** S3.3.1 tag row for one play, by the side of the ball the tagger is breaking down. */
export function tagRow(p: FilmPlay): FieldRow {
  const situation = { down: String(p.down), distance: distanceBand(p.distanceYd), hash: p.hash, zone: fieldZone(p.yardsToGoalYd) };
  if (p.side === 'offense') {
    const rp = runPass(p);
    return {
      ...situation, personnel: p.personnel, formation: v(p.formation), motion: v(p.motion), runPass: rp, concept: v(p.concept),
      ...(rp === 'pass' ? { protection: v(p.protection) } : {}), result: resultOf(p),
    };
  }
  return { ...situation, personnel: p.personnel, front: v(p.front), coveragePost: v(p.coverageFamily), pressure: pressureOf(p), result: resultOf(p) };
}

/** Situation cells of the tendency tables (S3.4.1 sections: downs, third downs by distance, red zone). */
export function situationOf(p: FilmPlay): string {
  if (p.yardsToGoalYd <= param('film.redZoneYd')) return 'red_zone';
  if (p.down === 3 || p.down === 4) return `d3_${distanceBand(p.distanceYd)}`;
  return `d${Math.min(p.down, 2)}`;
}

const callOf = (p: FilmPlay): string => (p.side === 'offense' ? runPass(p) : pressureOf(p) === 'none' ? 'four_man' : 'pressure');

/**
 * True tendencies of one side: for every situation cell with enough plays, the most-called call and its share
 * (key `side:cell:call`). A share near 1 is a strong tendency; cells under the minimum sample are left out.
 */
export function tendenciesOf(plays: readonly FilmPlay[], side: FilmSide): TrueTendency[] {
  const cells = new Map<string, Map<string, number>>();
  for (const p of taggable(plays)) {
    if (p.side !== side) continue;
    const cell = situationOf(p);
    const m = cells.get(cell) ?? new Map<string, number>();
    m.set(callOf(p), (m.get(callOf(p)) ?? 0) + 1);
    cells.set(cell, m);
  }
  const out: TrueTendency[] = [];
  for (const [cell, m] of [...cells].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const n = [...m.values()].reduce((s, x) => s + x, 0);
    if (n < param('film.tendencyMinN')) continue;
    const [call, count] = [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]!;
    out.push({ key: `${side}:${cell}:${call}`, share: count / n });
  }
  return out;
}

/** The opponent's most-used looks, most used first (S3.3.2: "their top eight runs against our base front"). */
export function topLooks(plays: readonly FilmPlay[], side: FilmSide, count: number): FieldRow[] {
  const seen = new Map<string, { row: FieldRow; n: number }>();
  for (const p of taggable(plays)) {
    if (p.side !== side) continue;
    const row: FieldRow = side === 'offense'
      ? { personnel: p.personnel, formation: v(p.formation), runPass: runPass(p), concept: v(p.concept) }
      : { personnel: p.personnel, front: v(p.front), coveragePost: v(p.coverageFamily), pressure: pressureOf(p) };
    const key = Object.values(row).join('|');
    const e = seen.get(key);
    if (e) e.n++; else seen.set(key, { row, n: 1 });
  }
  return [...seen.entries()].sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)).slice(0, count).map(([, e]) => e.row);
}

/** The side of the opponent a seat breaks down: an offensive coach studies the defense he will face, and the reverse. */
export const facingSide = (seatSide: FilmSide): FilmSide => (seatSide === 'offense' ? 'defense' : 'offense');

/**
 * The film refs of a breakdown's tag rows, in the order `filmTruth` builds them (S3.3.1 rule 4: the staff uses the
 * tagger's rows as he entered them, so each row must find its play again). `seatSide` as in `filmTruth`.
 */
export function taggingRefs(week: FilmWeek, seatSide: FilmSide | null): string[] {
  const study = facingSide(seatSide ?? 'defense');
  return taggable(week.opponentRecent).filter((p) => p.side === study).map((p) => p.ref);
}

/**
 * A truth source from the week's film. `seatSide` is the seat's side of the ball (a seat on neither side, such as
 * special teams or a program-wide seat, studies the opponent's offense). Week 1 (no film yet) and duties the film
 * does not cover use `fallback`. Snap grades take the snap count from the last game; whether each snap was right is
 * not on film yet (no per-player assignment truth), so those marks still come from `snapTruth`.
 */
export function filmTruth(week: FilmWeek, seatSide: FilmSide | null, fallback: TruthSource, snapTruth: (snaps: number) => readonly SnapMark[]): TruthSource {
  const side: FilmSide = seatSide ?? 'defense';
  const study = facingSide(side);
  return {
    task(duty: DutyDef): DutyTask {
      switch (duty.kind) {
        case 'tagging': {
          const rows = taggable(week.opponentRecent).filter((p) => p.side === study).map(tagRow);
          return rows.length > 0 ? { kind: 'tagging', rows } : fallback.task(duty);
        }
        case 'cards': {
          const rows = topLooks(week.opponentRecent, study, param('film.cardsPerDay'));
          return rows.length > 0 ? { kind: 'cards', rows } : fallback.task(duty);
        }
        case 'drawings': {
          const rows = topLooks(week.ownLast, side, param('film.drawingsPerWeek'));
          return rows.length > 0 ? { kind: 'drawings', rows } : fallback.task(duty);
        }
        case 'tendency': {
          const truth = tendenciesOf(week.opponentAll, study);
          const sample = taggable(week.opponentRecent).filter((p) => p.side === study).length;
          return truth.length > 0 ? { kind: 'tendency', truth, sample } : fallback.task(duty);
        }
        case 'self_scout': {
          const truth = tendenciesOf(week.ownRecent, side);
          return truth.length > 0 ? { kind: 'self_scout', truth } : fallback.task(duty);
        }
        case 'snap_grades': {
          const snaps = taggable(week.ownLast).filter((p) => p.side === side).length;
          return snaps > 0 ? { kind: 'snap_grades', snaps: snapTruth(snaps) } : fallback.task(duty);
        }
        default: return fallback.task(duty);
      }
    },
  };
}
