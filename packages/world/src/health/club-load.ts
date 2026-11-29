// Club injury load (D11.1.1, J10.6.1). Real clubs' injury burdens persist: in-season out episodes per club are
// over-dispersed (var/mean about 2.2) and correlate year to year (r 0.35-0.51, nflverse 2021-24), which per-player
// chance alone cannot give. Each club carries a multiplier on every in-game injury hazard, passed to the engine as
// SimTeam.injuryLoad. Its log is a stationary AR(1) by season: log-SD clubLoad.logSd.<level>, lag-1 autocorrelation
// clubLoad.rho.<level>, mean shifted by -sd^2/2 so the league mean multiplier is 1 and games lost do not move.
// The value is rebuilt from the world seed (one normal per club and season, summed back CLUB_LOAD_YEARS seasons), so
// it needs no saved state and is the same every time a season is replayed.
import { dExp, stream, type WorldSeed } from '@gm/engine-core';
import { param } from './params.ts';

/** Seasons summed back: rho^40 is under 1e-4 at the pro rho. */
export const CLUB_LOAD_YEARS = 40;
const STREAM = 'health.clubLoad';

/** The club's injury-load multiplier in `seasonYear` at `level` ('pro' or 'college'); 1 where the level's log-SD is 0. */
export function clubLoad(seed: WorldSeed, teamId: number, seasonYear: number, level: string): number {
  let sd = 0, rho = 0;
  try { sd = param(`clubLoad.logSd.${level}`); rho = param(`clubLoad.rho.${level}`); } catch { return 1; }
  if (sd <= 0) return 1;
  const shock = sd * Math.sqrt(1 - rho * rho);
  let x = 0, w = 1;
  for (let k = 0; k < CLUB_LOAD_YEARS; k++) {
    x += w * shock * stream(seed, STREAM, [teamId, seasonYear - k]).normal();
    w *= rho;
  }
  return dExp(x - (sd * sd) / 2);
}

/** `clubLoad` for a club of the live world this season, at its competition's level. */
export function clubLoadOf(world: { readonly seed: WorldSeed; readonly date: { readonly seasonYear: number }; readonly teams: readonly { readonly id: number; readonly competitionId: number }[]; readonly competitions: readonly { readonly id: number; readonly level: string }[] }, teamId: number): number {
  const t = world.teams.find((x) => x.id === teamId);
  const c = t && world.competitions.find((x) => x.id === t.competitionId);
  return c ? clubLoad(world.seed, teamId, world.date.seasonYear, c.level) : 1;
}
