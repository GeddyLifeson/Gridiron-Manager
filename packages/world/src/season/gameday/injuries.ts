// A real game's injuries (J10.6.1 `injury` truth events) as D11 inputs for the world (GamePlayed.injuries), for the
// sides that fielded world people (engine player id = person id, team.ts). A placeholder side has no people behind
// its ids, so its injuries are dropped rather than guessed (health/from-engine.ts).
import type { GameInjury } from '../../loop/types.ts';
import { injuriesFromTruth } from '../../health/from-engine.ts';

/** Only what this reads of a truth event. */
interface EventLike { readonly type: string; readonly playerId?: number | null; readonly code?: string; readonly playerIds?: readonly number[] | null }
/** Only what this reads of a play record. */
interface RecordLike { readonly truth: { readonly events: readonly EventLike[] } }

/**
 * Injuries of one game for its world sides. `teams` are both sides' players (home first) and the world team id of
 * each side; `worldSides` marks the sides whose players are world people. A true concussion (head-impact injury)
 * whose play has no `concussion_evaluation` for that player was not found on the sideline (J10.7.2, fouls-injuries
 * stage: the evaluation is drawn once per player and play); it is reported with `evaluationMissed`.
 */
export function gameInjuries(
  records: readonly RecordLike[], teams: readonly [readonly { readonly playerId: number }[], readonly { readonly playerId: number }[]],
  teamIds: readonly [number, number], worldSides: readonly [boolean, boolean] = [true, true],
): GameInjury[] {
  const sideOf = new Map<number, 0 | 1>();
  ([0, 1] as const).forEach((s) => { if (worldSides[s]) for (const p of teams[s]) sideOf.set(p.playerId, s); });
  const playerOf = (id: number) => { const s = sideOf.get(id); return s === undefined ? undefined : { personId: id, teamId: teamIds[s] }; };
  const out: GameInjury[] = [];
  for (const r of records) {
    const events = r.truth.events.filter((e) => e.type === 'injury' && typeof e.playerId === 'number' && sideOf.has(e.playerId));
    if (events.length === 0) continue;
    const evaluated = new Set<number>();
    for (const e of r.truth.events) if (e.type === 'detail' && e.code === 'concussion_evaluation') for (const id of e.playerIds ?? []) evaluated.add(id);
    const missed = new Set<number>();
    for (const e of events) if ((e as { headImpact?: boolean }).headImpact === true && !evaluated.has(e.playerId!)) missed.add(e.playerId!);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    out.push(...injuriesFromTruth(events as any, playerOf, missed));
  }
  return out;
}
