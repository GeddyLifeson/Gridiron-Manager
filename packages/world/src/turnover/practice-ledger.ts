// The seat team's practice reps for the season (D7.2.1, D7.7.1, H3 "What a builder needs"). The career's
// practice desk credits each block's reps per player and attribute (league `development.creditReps`) and
// adds them here; the development pass reads the season's average week for those players' in-season
// window in place of the default reps (development.ts). AI teams have no ledger and keep the default
// (`defaultWeeklyReps`), so world runs without a career are unchanged.
//
// In season the default weekly reps are part game snaps and part practice. The practice part is
// `reps.inSeasonTechniqueShare` of the default (D7.7.1: in-season technique work is about half); the game
// part, the rest of the default, still works every attribute the position uses, so an attribute the
// practice plan never touches is kept up by games and does not decay unless he does not play. The
// practice credit is scaled by `reps.practiceCreditScale.<role>` so the staff's standard week gives the default
// practice part (calibration, practice-reps test in app-services).
import { development } from '@gm/league';
import type { AttributeId } from '@gm/schema';
import type { LiveWorld } from '../loop/types.ts';

export const PRACTICE_LEDGER_KEY = 'practice.seat';

export interface PlayerPracticeReps {
  /** Distinct season weeks the player took reps in. */
  readonly weeks: number;
  readonly lastWeek: number;
  /** Credited reps by attribute, summed over the season. */
  readonly reps: Readonly<Partial<Record<AttributeId, number>>>;
}

export interface PracticeLedger {
  readonly seasonYear: number;
  readonly teamId: number;
  /** World person id (as a string key) to his season's practice reps. */
  readonly players: Readonly<Record<string, PlayerPracticeReps>>;
}

export function practiceLedgerOf(world: LiveWorld): PracticeLedger | null {
  return (world.systemState.get(PRACTICE_LEDGER_KEY) as PracticeLedger | undefined) ?? null;
}

/**
 * Adds one practice block's credited reps for the seat team to this season's ledger. A new season (or a
 * new seat team) starts the ledger again. Keys are written in sorted order so the world hash is stable.
 */
export function recordPracticeReps(world: LiveWorld, teamId: number, credits: ReadonlyMap<string, Readonly<Partial<Record<AttributeId, number>>>>): void {
  if (credits.size === 0) return;
  const year = world.date.seasonYear, week = world.week;
  const now = practiceLedgerOf(world);
  const players: Record<string, PlayerPracticeReps> = now && now.seasonYear === year && now.teamId === teamId ? { ...now.players } : {};
  for (const id of [...credits.keys()].sort()) {
    const add = credits.get(id)!;
    const was = players[id];
    const reps: Partial<Record<AttributeId, number>> = { ...(was?.reps ?? {}) };
    for (const a of (Object.keys(add) as AttributeId[]).sort()) reps[a] = (reps[a] ?? 0) + add[a]!;
    const sorted: Partial<Record<AttributeId, number>> = {};
    for (const a of (Object.keys(reps) as AttributeId[]).sort()) sorted[a] = reps[a]!;
    const newWeek = !was || was.lastWeek !== week;
    players[id] = { weeks: (was?.weeks ?? 0) + (newWeek ? 1 : 0), lastWeek: week, reps: sorted };
  }
  const ordered: Record<string, PlayerPracticeReps> = {};
  for (const id of Object.keys(players).sort()) ordered[id] = players[id]!;
  world.systemState.set(PRACTICE_LEDGER_KEY, { seasonYear: year, teamId, players: ordered });
}

/**
 * One player's in-season weekly reps from the ledger: the game part of the default on every attribute
 * his position works, plus his average practice week (credit times `reps.practiceCreditScale.<role>`).
 */
export function inSeasonWeeklyReps(n: development.DevNumbers, position: string, role: development.Role, entry: PlayerPracticeReps): Partial<Record<AttributeId, number>> {
  const family = development.familyOf(position);
  const share = development.num(n, 'reps.inSeasonTechniqueShare');
  const scale = development.num(n, `reps.practiceCreditScale.${role}`);
  const game = development.defaultWeeklyReps(n, family, 'inSeason', role);
  const out: Partial<Record<AttributeId, number>> = {};
  for (const a of Object.keys(game) as AttributeId[]) out[a] = game[a]! * (1 - share);
  const weeks = Math.max(1, entry.weeks);
  for (const a of Object.keys(entry.reps) as AttributeId[]) out[a] = (out[a] ?? 0) + (entry.reps[a]! / weeks) * scale;
  return out;
}

/** In-season weekly reps of every player in this season's ledger (the season the development pass closes). */
export function seasonPracticeReps(world: LiveWorld): ReadonlyMap<number, PlayerPracticeReps> {
  const l = practiceLedgerOf(world);
  const out = new Map<number, PlayerPracticeReps>();
  if (!l || l.seasonYear !== world.date.seasonYear) return out;
  for (const id of Object.keys(l.players).sort()) out.set(Number(id), l.players[id]!);
  return out;
}
