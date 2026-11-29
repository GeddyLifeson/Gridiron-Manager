// What each player of the user's team did in each seat game: snaps by unit, the team's snaps by unit, carries,
// receptions, targets and the spots he lined up at (career wiring audit item 8, part 8). The career's snap-share,
// touches, targets and position promises (L1.3.1) are judged on it (player-talks.ts), and the player card's
// "visible facts" (L1.1.4: targets, snaps) read it.
//
// Definitions (research/promise-usage-definitions-2026-11-29.md):
// - Snap share: his snaps on a unit over the team's snaps on that unit that game, offense, defense and special
//   teams apart (Verified: Sports Reference snap-count FAQ, FantasyPros, nflverse snap counts). A man on both
//   sides counts his better share; special teams are not part of the promise.
// - Touches: rushing attempts + receptions (Verified: RotoWire, StatRankings, SI touches report; Sports
//   Reference's Play Index also adds returns, not used).
// - Targets: the engine's `targets` credit (intended receiver of a forward pass attempt).
// - Position: the play's role label (J1.4.1) mapped to the position slot (captains.ts SLOT_OF_POSITION keys),
//   scrimmage snaps only. H is the move spot: counted at his own slot when that is WR or TE. The reference
//   resolver labels players by unit only; there he counts at his own listed slot (the tick engine, the careers'
//   default, labels every spot).
//
// Snaps come from the stats credits (D14.1.1: a live play counts even when a penalty wipes it out), so the team
// totals match the box score. Only sides made of world people are recorded (their engine ids are person ids).
// Stored under the world's system state key `career.participation`, the current and previous season only (a
// promise runs at most over the games after it was made; older games are never read).
import type { PlayRecord, WorldDate } from '@gm/schema';
import type { loop } from '@gm/world';

export const PARTICIPATION_KEY = 'career.participation';

/** One player's game. `at` counts scrimmage snaps by position slot. */
export interface ParticipantRow {
  readonly id: number;
  readonly off: number;
  readonly def: number;
  readonly st: number;
  readonly carries: number;
  readonly receptions: number;
  readonly targets: number;
  readonly at: Readonly<Record<string, number>>;
}

/** One side's game as the season session saw it (season-session game id, before the world date is known). */
export interface SideParticipation {
  readonly gameId: number;
  /** Season-session team id of the side. */
  readonly seasonTeamId: number;
  readonly teamSnaps: { readonly off: number; readonly def: number; readonly st: number };
  readonly players: readonly ParticipantRow[];
  /** A postseason game (absent on regular-season games and on records filed before the flag). */
  readonly postseason?: true;
}

export interface ParticipationGame extends SideParticipation {
  readonly seasonYear: number;
  readonly dayIndex: number;
  /** World team id. */
  readonly teamId: number;
}

export interface ParticipationStore { readonly v: 1; readonly games: readonly ParticipationGame[] }

/** Role label (J1.4.1, the content port's role order) to position slot. H is resolved per player. */
const SLOT_OF_ROLE: Readonly<Record<string, string>> = {
  LT: 'T', RT: 'T', LG: 'G', RG: 'G', C: 'C', Q: 'QB', QB: 'QB', R: 'RB', RB: 'RB', F: 'RB', X: 'WR', Z: 'WR', Y: 'TE',
  LDE: 'DE', RDE: 'DE', LDT: 'DT', RDT: 'DT', NT: 'DT', MIKE: 'LB', WILL: 'LB', SAM: 'LB', LCB: 'CB', RCB: 'CB', NB: 'CB', SS: 'S', FS: 'S',
};

/**
 * The slot a role label stands for; `ownSlot` resolves the move spot H. A bare unit label (the reference resolver
 * fields players by unit only, `offense` / `defense`) places him at his own listed slot: that engine has no spots.
 * Null: no slot (a kicking or return label, or an unknown one).
 */
export function slotOfRole(role: string, ownSlot: string | null): string | null {
  if (role === 'H') return ownSlot === 'TE' ? 'TE' : 'WR';
  if (role === 'offense' || role === 'defense') return ownSlot;
  return SLOT_OF_ROLE[role.toUpperCase()] ?? null;
}

interface Credit { readonly side: number; readonly playerId: number | null; readonly statId: string; readonly value: number }

/**
 * One side's participation from a game's play records. `credits` is the stats module's per-play credit function;
 * `slotOf` gives a player's own position slot (for the move spot H).
 */
export function sideParticipation(
  records: readonly PlayRecord[], side: 0 | 1, credits: (r: PlayRecord) => readonly Credit[], slotOf: (id: number) => string | null,
): { teamSnaps: { off: number; def: number; st: number }; players: ParticipantRow[] } {
  const team = { off: 0, def: 0, st: 0 };
  const rows = new Map<number, { off: number; def: number; st: number; carries: number; receptions: number; targets: number; at: Record<string, number> }>();
  const row = (id: number) => { let r = rows.get(id); if (!r) rows.set(id, (r = { off: 0, def: 0, st: 0, carries: 0, receptions: 0, targets: 0, at: {} })); return r; };
  for (const rec of records) {
    let off = false, def = false, st = false;
    for (const c of credits(rec)) {
      if (c.side !== side || c.playerId === null) continue;
      const r = row(c.playerId);
      switch (c.statId) {
        case 'snaps_offense': r.off += c.value; off = true; break;
        case 'snaps_defense': r.def += c.value; def = true; break;
        case 'snaps_special_teams': r.st += c.value; st = true; break;
        case 'rush_carries': r.carries += c.value; break;
        case 'receptions': r.receptions += c.value; break;
        case 'targets': r.targets += c.value; break;
        default: break;
      }
    }
    if (off) team.off++;
    if (def) team.def++;
    if (st) team.st++;
    // The spot he lined up at, on scrimmage snaps: the offense is `snapping`, the defense `opposing`.
    const fielded = off ? rec.calls.snapping.players : def ? rec.calls.opposing.players : null;
    if (fielded) for (const p of fielded) {
      const slot = slotOfRole(p.role, slotOf(p.playerId));
      if (slot === null) continue;
      const r = row(p.playerId);
      r.at[slot] = (r.at[slot] ?? 0) + 1;
    }
  }
  const players = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([id, r]) => ({ id, ...r }));
  return { teamSnaps: team, players };
}

export function participationOf(world: loop.LiveWorld): ParticipationStore {
  return (world.systemState.get(PARTICIPATION_KEY) as ParticipationStore | undefined) ?? { v: 1, games: [] };
}

/** Files the seat's finished games under the world's date. Games of seasons before the previous one are dropped. */
export function fileParticipation(world: loop.LiveWorld, games: readonly SideParticipation[], teamIdOf: (seasonTeamId: number) => number | null): number {
  if (!games.length) return 0;
  const store = participationOf(world);
  const year = world.date.seasonYear;
  const kept = store.games.filter((g) => g.seasonYear >= year - 1);
  let n = 0;
  for (const g of games) {
    const teamId = teamIdOf(g.seasonTeamId);
    if (teamId === null) continue;
    if (kept.some((k) => k.gameId === g.gameId && k.seasonYear === year && k.teamId === teamId)) continue;
    kept.push({ ...g, teamId, seasonYear: year, dayIndex: world.date.dayIndex });
    n++;
  }
  world.systemState.set(PARTICIPATION_KEY, { v: 1, games: kept } satisfies ParticipationStore);
  return n;
}

/** True when the game is after the date (a later season, or the same season on a later day). */
function after(g: ParticipationGame, d: WorldDate): boolean {
  return g.seasonYear > d.seasonYear || (g.seasonYear === d.seasonYear && g.dayIndex > d.dayIndex);
}

/** One player's games for his team after a date, oldest first: the team played them whether he dressed or not. */
export interface PlayerGame {
  readonly snapShare: number;
  readonly touches: number;
  readonly targets: number;
  readonly scrimmageSnaps: number;
  readonly at: Readonly<Record<string, number>>;
}

export function playerGamesSince(world: loop.LiveWorld, teamId: number, playerId: number, since: WorldDate | null): PlayerGame[] {
  const out: PlayerGame[] = [];
  for (const g of participationOf(world).games) {
    if (g.teamId !== teamId || (since !== null && !after(g, since))) continue;
    const r = g.players.find((p) => p.id === playerId);
    const share = r ? Math.max(g.teamSnaps.off ? r.off / g.teamSnaps.off : 0, g.teamSnaps.def ? r.def / g.teamSnaps.def : 0) : 0;
    out.push({ snapShare: share, touches: r ? r.carries + r.receptions : 0, targets: r?.targets ?? 0, scrimmageSnaps: r ? r.off + r.def : 0, at: r?.at ?? {} });
  }
  return out;
}

/** Share of his scrimmage snaps over these games at a slot; null when he had none. */
export function positionShare(games: readonly PlayerGame[], slot: string): number | null {
  let at = 0, all = 0;
  for (const g of games) { at += g.at[slot] ?? 0; all += g.scrimmageSnaps; }
  return all === 0 ? null : at / all;
}

/**
 * His regular-season games this season in which he took at least one snap (offense, defense or special teams):
 * the appearances the college redshirt line counts (T5.2.1; postseason games do not count, F-college-keys-0008).
 */
export function regularAppearances(world: loop.LiveWorld, teamId: number, playerId: number, seasonYear: number): number {
  let n = 0;
  for (const g of participationOf(world).games) {
    if (g.teamId !== teamId || g.seasonYear !== seasonYear || g.postseason) continue;
    const r = g.players.find((p) => p.id === playerId);
    if (r && r.off + r.def + r.st > 0) n++;
  }
  return n;
}
