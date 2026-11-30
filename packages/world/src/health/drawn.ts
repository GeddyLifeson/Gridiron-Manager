// Injuries for games that cannot make their own (D11.1.1, J14.1.1 "player deltas: injuries"). History
// seasons play the reference resolver on placeholder rosters (ruling 2026-11-29, MA-99), which makes no
// injury events, so no injury would ever reach a world person and the D11 health step would idle for a
// century and a half. This wrapper gives each such game injuries drawn from measured game injury rates
// (data/drawn-rates.json, every row cites a fact) onto the clubs' own active players.
//
// Per club and game: the count is Poisson with the level's measured time-loss injuries per team game; each
// injury picks a position group by its measured share of game injuries (among the groups the club has),
// then a player of that group uniformly, then a body region by its measured share. The severity seed is
// uniform; D11 maps region and seed to a catalogue row and grade (`diagnosisOf`), and the catalogue's
// sourced recovery decides the time out. A game whose port reports injuries (the tick engine with world
// rosters) is left as it is. Randomness: one stream per game and side, keyed by the world seed and game id,
// so the draw is the same however the week's games are batched or which worker played them.
import { stream } from '@gm/engine-core';
import { healthOf } from './binding.ts';
import type { GameBatchPort, GameInjury, GamePlayed, GameRequest, LiveWorld } from '../loop/types.ts';
import rates from './data/drawn-rates.json' with { type: 'json' };

export const STREAM_DRAWN = 'world.health.drawn';

export type Level = 'pro' | 'college';
export interface DrawnRates {
  /** Time-loss injuries per team per game. */
  readonly perTeamGame: number;
  /** Position group to its share of game injuries. */
  readonly groups: Readonly<Record<string, number>>;
  /** Catalogue report-level region id to its share of game injuries. */
  readonly regions: Readonly<Record<string, number>>;
}
/** A level's row as measured: per team game, or per team season (divided by the world's own season length). */
export interface MeasuredRates {
  readonly perTeamGame?: number;
  readonly perTeamSeason?: number;
  readonly groups: Readonly<Record<string, number>>;
  readonly regions: Readonly<Record<string, number>>;
  readonly factIds: readonly string[];
}
interface RatesFile { readonly positionGroup: Readonly<Record<string, string>>; readonly levels: Readonly<Record<Level, MeasuredRates>> }
export const DRAWN_RATES = rates as unknown as RatesFile;

/** A level's rates per team game; `seasonGames` (the level's regular-season games) converts a per-season row. */
export function drawnRatesFor(level: Level, seasonGames: number): DrawnRates {
  const m = DRAWN_RATES.levels[level];
  const perTeamGame = m.perTeamGame ?? (m.perTeamSeason !== undefined && seasonGames > 0 ? m.perTeamSeason / seasonGames : undefined);
  if (perTeamGame === undefined) throw new Error(`drawn injuries: no rate for ${level}`);
  return { perTeamGame, groups: m.groups, regions: m.regions };
}

/** Position id (D1 playing block) to the position group the injury shares are measured by. */
export function groupOf(position: string): string | null {
  return DRAWN_RATES.positionGroup[position] ?? null;
}

/** J10 mechanism the region implies (the D11 catalogue reads only the region; the mechanism is a label). */
export function mechanismOf(region: string): string {
  if (region === 'concussion') return 'head_impact';
  if (region === 'hamstring' || region === 'groin' || region === 'calf') return 'noncontact_sprint';
  if (['shoulder', 'ribs', 'hand', 'elbow', 'back', 'neck', 'chest', 'wrist'].includes(region)) return 'contact_upper';
  return 'contact_lower';
}

export interface DrawnBinding {
  readonly rates: (level: Level) => DrawnRates;
  readonly levelOfTeam: (world: LiveWorld, teamId: number) => Level;
  /** True when the player cannot play this week. Left out: the D11 state (`isOut`), read once per batch. */
  readonly isOut?: (world: LiveWorld, personId: number) => boolean;
}

/** Poisson count by inversion; one uniform per step, at most `cap` steps. */
function poisson(lambda: number, u: () => number, cap = 40): number {
  // exp(-lambda) by the product of uniforms (Knuth), which needs no transcendental call: count uniforms
  // until their product falls below exp(-lambda), computed here as a running product of e^-1 factors.
  const limit = expNeg(lambda);
  let k = 0, p = u();
  while (p > limit && k < cap) { k++; p *= u(); }
  return k;
}

/** e^-x for 0 <= x <= 40 by repeated squaring of a fixed-precision series (core purity: no Math.exp). */
function expNeg(x: number): number {
  // Series for e^-(x/2^n) with x/2^n < 0.01, then square n times.
  let n = 0, y = x;
  while (y > 0.01) { y /= 2; n++; }
  let term = 1, sum = 1;
  for (let i = 1; i < 8; i++) { term *= -y / i; sum += term; }
  for (let i = 0; i < n; i++) sum *= sum;
  return sum;
}

function pick(entries: readonly (readonly [string, number])[], u: number): string {
  let total = 0;
  for (const [, w] of entries) total += w;
  let acc = 0;
  for (const [k, w] of entries) { acc += w / total; if (u < acc) return k; }
  return entries[entries.length - 1]![0];
}

/** One club's drawn injuries for one game. */
export function drawTeamInjuries(world: LiveWorld, b: DrawnBinding, teamId: number, gameId: number, side: 0 | 1, isOut: (personId: number) => boolean = (id) => b.isOut?.(world, id) ?? false): GameInjury[] {
  const r = b.rates(b.levelOfTeam(world, teamId));
  const byGroup = new Map<string, number[]>();
  for (const id of world.rosters.get(teamId) ?? []) {
    const p = world.people.get(id);
    if (!p?.playing || world.status.get(id) !== 'active' || isOut(id)) continue;
    const g = groupOf(p.playing.position);
    if (g === null || !(r.groups[g]! > 0)) continue;
    let l = byGroup.get(g);
    if (!l) { l = []; byGroup.set(g, l); }
    l.push(id);
  }
  if (byGroup.size === 0) return [];
  const s = stream(world.seed, STREAM_DRAWN, [world.date.seasonYear, gameId, side]);
  const u = (): number => s.uniform();
  const n = poisson(r.perTeamGame, u);
  const groups = [...byGroup.keys()].sort().map((g) => [g, r.groups[g]!] as const);
  const regions = Object.entries(r.regions).sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const out: GameInjury[] = [];
  const hurt = new Set<number>();
  for (let i = 0; i < n; i++) {
    const ids = byGroup.get(pick(groups, u()))!.slice().sort((x, y) => x - y);
    const personId = ids[Math.min(ids.length - 1, Math.floor(u() * ids.length))]!;
    const region = pick(regions, u());
    const severitySeed = u();
    if (hurt.has(personId)) continue; // one injury per player per game
    hurt.add(personId);
    out.push({ personId, teamId, mechanism: mechanismOf(region), region, severitySeed, headImpact: region === 'concussion', evaluationMissed: false });
  }
  return out;
}

/** The game port with drawn injuries on every game whose port reports none. */
export function withDrawnInjuries(port: GameBatchPort, b: DrawnBinding): GameBatchPort {
  return (reqs: readonly GameRequest[]): readonly GamePlayed[] => {
    const played = port(reqs);
    // The out list cannot change inside one batch (health runs after the games step).
    const sets = new Map<LiveWorld, (id: number) => boolean>();
    const outOf = (w: LiveWorld): ((id: number) => boolean) => {
      let f = sets.get(w);
      if (!f) {
        if (b.isOut) { const g = b.isOut; f = (id) => g(w, id); } else {
          const set = new Set<number>();
          for (const c of healthOf(w).cases) if (c.shown.known && c.shown.state === 'not_cleared') set.add(c.personId);
          f = (id) => set.has(id);
        }
        sets.set(w, f);
      }
      return f;
    };
    return played.map((g, i) => {
      if (g.injuries !== undefined) return g;
      const req = reqs[i]!;
      const w = req.world;
      const injuries = [
        ...drawTeamInjuries(w, b, req.game.homeTeamId, req.game.gameId, 0, outOf(w)),
        ...drawTeamInjuries(w, b, req.game.awayTeamId, req.game.gameId, 1, outOf(w)),
      ];
      return { ...g, injuries };
    });
  };
}
