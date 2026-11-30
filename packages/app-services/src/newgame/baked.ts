// The baked master data (Marlon 2026-11-26): data gathered from Marlon's own full 1869-to-today run ships
// with the game, read only. The new-game flow reads it for the setup screen's time estimate and the
// league shape at a start; a player's rerun or shorter history never writes it. The loader belongs to the
// bake thread (packages/world/src/bake/); this is the shape the picker reads, bound when it lands.
import { generation, loop } from '@gm/world';
import { stableJson } from './stable-json.ts';

export interface LeagueShape { readonly teamsActive: number; readonly people: number; readonly hallMembers: number }

export interface BakedHistory {
  /** True while the shipped file is not from a finished master run. The screen says the estimate is provisional. */
  readonly provisional: boolean;
  estimateHistorySeconds(input: { readonly seasons: number; readonly size: generation.SizePreset; readonly benchmarkRatio: number }): number;
  shapeAt(seasonsBack: number): LeagueShape | null;
}

/**
 * Measured on the container, one core, small world: one history season of real games and steps on the reference
 * resolver (history seasons use it, ruling 2026-11-29), setup included. 2026-11-30: 55.6 s and 58.5 s, seed
 * 00000000000a11ce, 1,117 games (scripts/history-season-probe.ts). The tick engine took about 0.4 s a game (~450 s).
 * Later 2026-11-30 the living world joined the past (health, statistics, needs, memory, news...): side-by-side runs
 * of the same seed put the first season at 1.38x and later seasons at about 1.33x the old binding, so both
 * constants are the old measurements times 1.38 (estimates; a later season also runs the full offseason cycle).
 * Later still (PR 615): history games skip per-play hashes, roster moves stop repeating work, and games and
 * development run on a helper pool. Two small seasons (both cycles) took 124 s on the container with 3 threads,
 * so small is 62 s a season; standard keeps the old standard-to-small ratio (an estimate). On Marlon's PC
 * (3 helpers) the first small season measured 37.9 s.
 */
export const MEASURED_SECONDS_PER_SEASON_SMALL = 62;
/** The same probe on a standard world (298 teams, 1,832 games): 98.4 s and 99.3 s. Full measured the same today. */
export const MEASURED_SECONDS_PER_SEASON_STANDARD = 108;

/**
 * The estimate before the bake lands: the X10.3.3 formula with this build's measured season time, scaled
 * by the machine's own benchmark ratio. Marked provisional.
 */
export const FALLBACK_BAKED: BakedHistory = Object.freeze({
  provisional: true,
  estimateHistorySeconds: ({ seasons, size, benchmarkRatio }: { seasons: number; size: generation.SizePreset; benchmarkRatio: number }) =>
    loop.scaledEstimate(loop.historySeconds({ seasons, gamesPerSeason: 0, gameMs: 0, seasonMs: (size === 'small' ? MEASURED_SECONDS_PER_SEASON_SMALL : MEASURED_SECONDS_PER_SEASON_STANDARD) * 1000 }), benchmarkRatio, 1),
  shapeAt: () => null,
});

/** A fingerprint of baked data, compared before and after a rerun (the never-changed check). */
export function bakedFingerprint(data: unknown): string {
  return stableJson(data);
}
