// The camp stop (M6, C4.4.4; Marlon's coordinator 2026-12-01: AI clubs never held a 90-man camp roster). The
// world's calendar has no preseason weeks, so the real offseason order is kept as three moments at week 0 of each
// season after the first, all before the week's games:
//
//   1. the offseason pass (OFFSEASON_ORDER): clubs founded or folded, coaching changes, free agency, the draft and
//      undrafted signings, to the offseason roster limit of 90 (roster.offseason_limit, F-league-0070, Verified);
//   2. camp and the preseason: the world stands with 90-man rosters (the stage is 'camp'; a career can stop here);
//   3. the camp pass (CAMP_ORDER): the cut to 53 at the deadline (2026: 30 August, F-league-0092, Verified) and
//      the street market after it. The league year's contracts open after the cut, as they did before.
//
// Before this file the moves step ran after week 0's games, so every club played the season's first week with
// last season's roster and went from 90 to 53 inside one step.
//
// The stage lives in `systemState` under PRESEASON_KEY: { season, stage } plus what the offseason pass hands the
// camp pass (the draft rounds of the year's picks, the contracts step's signings). Plain data, saved with the world.
import type { LiveWorld } from './types.ts';

export const PRESEASON_KEY = 'preseason';

/** 'offseason': the offseason pass is running; 'camp': camp is open at up to 90; 'cut': rosters are cut for the season. */
export type PreseasonStage = 'offseason' | 'camp' | 'cut';

export interface PreseasonState {
  readonly v: 1;
  readonly season: number;
  readonly stage: PreseasonStage;
  /** The year's draft picks and their rounds, for the cut (turnover moves.ts). */
  readonly drafted?: readonly (readonly [number, number])[];
  /** The contracts step's signings of the offseason pass, opened after the cut (contracts/step.ts). */
  readonly signings?: readonly (readonly [number, unknown])[];
}

export function preseasonOf(world: LiveWorld): PreseasonState | undefined {
  const s = world.systemState?.get(PRESEASON_KEY) as PreseasonState | undefined;
  return s && s.season === world.date.seasonYear ? s : undefined;
}

/** This season's camp stage, or null when the offseason pass has not run (or the world is in its first season). */
export function campStage(world: LiveWorld): PreseasonStage | null {
  return preseasonOf(world)?.stage ?? null;
}

/** Writes this season's stage, keeping what the passes stashed in it. */
export function setPreseason(world: LiveWorld, patch: Partial<Omit<PreseasonState, 'v' | 'season'>>): void {
  const prev = preseasonOf(world);
  const next: PreseasonState = { v: 1, season: world.date.seasonYear, stage: prev?.stage ?? 'offseason', ...(prev ?? {}), ...patch };
  // Stashes are only for the season's two passes; once cut, they are dropped so the world carries nothing stale.
  if (next.stage === 'cut') world.systemState.set(PRESEASON_KEY, { v: 1, season: next.season, stage: 'cut' } satisfies PreseasonState);
  else world.systemState.set(PRESEASON_KEY, next);
}
