// A real game's injuries (J10.6.1 `injury` truth events) as D11 inputs for the world (GamePlayed.injuries), for the
// sides that fielded world people (engine player id = person id, team.ts). A placeholder side has no people behind
// its ids, so its injuries are dropped rather than guessed (health/from-engine.ts).
import type { GameInjury } from '../../loop/types.ts';
import { injuriesFromTruth } from '../../health/from-engine.ts';

/** Only what this reads of a play record. */
interface RecordLike { readonly truth: { readonly events: readonly { readonly type: string; readonly playerId?: number | null }[] } }

/**
 * Injuries of one game for its world sides. `teams` are both sides' players (home first) and the world team id of
 * each side; `worldSides` marks the sides whose players are world people. Missed concussions (J10.7.2) are not
 * read from the game yet: every head injury is reported as found.
 */
export function gameInjuries(
  records: readonly RecordLike[], teams: readonly [readonly { readonly playerId: number }[], readonly { readonly playerId: number }[]],
  teamIds: readonly [number, number], worldSides: readonly [boolean, boolean] = [true, true],
): GameInjury[] {
  const sideOf = new Map<number, 0 | 1>();
  ([0, 1] as const).forEach((s) => { if (worldSides[s]) for (const p of teams[s]) sideOf.set(p.playerId, s); });
  const events = records.flatMap((r) => r.truth.events).filter((e) => e.type === 'injury' && typeof e.playerId === 'number' && sideOf.has(e.playerId));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return injuriesFromTruth(events as any, (id) => { const s = sideOf.get(id); return s === undefined ? undefined : { personId: id, teamId: teamIds[s] }; });
}
