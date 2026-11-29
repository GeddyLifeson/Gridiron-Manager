// J4.6.1 a unit of more or fewer than eleven. The call's `players` is whoever the coaches sent out; the play still has
// eleven slots per side. Players are laid on the slots by role label (the play's assignment roles), a slot nobody
// fills is a man who never came on (J5.1.1 missing: his slot is taken by a dressed player standing on the sideline,
// who never enters the play), and a player left over is a twelfth man, which the pre-snap phase flags (B2.4: too many
// in formation for the offense, too many on the field for the defense).
import { SLOTS_PER_TEAM, type FieldedPlayer, type SimTeam } from '@gm/schema';

export interface FieldedUnit {
  /** Eleven entries in slot order. */
  readonly players: readonly FieldedPlayer[];
  /** Team slots whose player never came on. */
  readonly missing: readonly number[];
  readonly extra: boolean;
}

/** Lays a short or long unit on the play's eleven slots by role. `roles[ts]` is the assignment role of team slot ts. */
export function fieldedUnit(players: readonly FieldedPlayer[], roles: readonly (string | null | undefined)[], team: SimTeam): FieldedUnit {
  const left = [...players];
  const out: (FieldedPlayer | null)[] = [];
  for (let ts = 0; ts < SLOTS_PER_TEAM; ts++) {
    const i = left.findIndex((p) => p.role === roles[ts]);
    out.push(i >= 0 ? left.splice(i, 1)[0]! : null);
  }
  // A slot whose role nobody carries takes a sent player with another label first (still on the field).
  const surplus = Math.max(0, players.length - SLOTS_PER_TEAM);
  for (let ts = 0; ts < SLOTS_PER_TEAM; ts++) if (out[ts] === null && left.length > surplus) out[ts] = { ...left.shift()!, role: roles[ts] ?? '' };
  const missing: number[] = [];
  const used = new Set(players.map((p) => p.playerId));
  const bench = team.players.map((p) => p.playerId).filter((id) => !used.has(id)).sort((a, b) => a - b);
  for (let ts = 0; ts < SLOTS_PER_TEAM; ts++) {
    if (out[ts] !== null) continue;
    const id = bench.shift();
    if (id === undefined) throw new Error(`tick resolver: team ${team.teamId} sent ${players.length} players and has no dressed player to stand in an empty slot`);
    out[ts] = { playerId: id, role: roles[ts] ?? '' };
    missing.push(ts);
  }
  return { players: out as FieldedPlayer[], missing, extra: left.length > 0 };
}
