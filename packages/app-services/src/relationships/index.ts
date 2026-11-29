// Relationship records in the save (L1.1.1; plans/head-coach-nuance.md item 5 wiring). Each witness on the head
// coach's side keeps a record of him (career players/record.ts). After a game, every game-management call he made
// that a witness saw becomes a `judgment_seen` event on that witness's record: the witness's own read of the call
// (the call's true edge plus his error, judgment.ts) and how it turned out.
//
// The true edge comes from the decision's truth view (models decisions, N3.1.2): the chosen option's value minus
// the best other option's value. The truth view is never shown to anyone; it only centres the witness's read, so
// luck washes out over a season (judgment.ts header).
//
// Respect read back from these records feeds `uptake` (I8.1.4) and `objectionThreshold` (L4), which already take
// it: `respectOf` is the one place they read it from.
import { stream } from '@gm/engine-core';
import { players } from '@gm/career';
import type { decisions } from '@gm/models';
import type { loop } from '@gm/world';
import type { WorldDate } from '@gm/schema';

type LiveWorld = loop.LiveWorld;

/** systemState key holding every record kept about the user's coach. */
export const RELATIONSHIPS_KEY = 'career.relationships';
const STREAM_JUDGMENT = 'career.relationships.judgment';

export interface RelationshipStore {
  /** By `${holderId}:${aboutId}`. */
  readonly records: Readonly<Record<string, players.RelationshipRecord>>;
}

const keyOf = (holderId: number, aboutId: number): string => `${holderId}:${aboutId}`;

export function relationshipStore(world: LiveWorld): RelationshipStore {
  return (world.systemState.get(RELATIONSHIPS_KEY) as RelationshipStore | undefined) ?? { records: {} };
}

export function recordOf(world: LiveWorld, holderId: number, aboutId: number): players.RelationshipRecord | null {
  return relationshipStore(world).records[keyOf(holderId, aboutId)] ?? null;
}

/** His respect for the coach (0 to 100), or undefined with no record so callers keep their neutral default. */
export function respectOf(world: LiveWorld, holderId: number, aboutId: number): number | undefined {
  return recordOf(world, holderId, aboutId)?.respect;
}

/**
 * True edge of a game-management call, in WP: the chosen option's value minus the best other option's value
 * (positive when the call was the better one). Null for anything but a game-management truth view.
 */
export function trueEdge(truth: decisions.TruthView | null, chosen: string): number | null {
  if (!truth || truth.kind !== 'game_management') return null;
  const mine = truth.options.find((o) => o.optionId === chosen);
  const others = truth.options.filter((o) => o.optionId !== chosen);
  if (!mine || others.length === 0) return null;
  let best = others[0]!.value;
  for (const o of others) if (o.value > best) best = o.value;
  return mine.value - best;
}

/** One call the witnesses saw: the decision, its truth view, and how it turned out on the field. */
export interface SeenCall {
  readonly decisionId: string;
  readonly chosen: string;
  readonly truth: decisions.TruthView | null;
  readonly result: players.SeenResult;
}

/** A person on his side who watched the game. */
export interface Witness {
  readonly personId: number;
  /** Football knowledge, 0 to 1 (players: football IQ; staff: calling or teaching knowledge). */
  readonly knowledge: number;
  readonly facets: Readonly<Record<string, number>>;
  /** The coach's regard with players (E5, 0 to 1), for a record that does not exist yet. */
  readonly coachRegard: number;
}

export interface GameJudgments {
  readonly gameId: number;
  readonly coachId: number;
  readonly season: number;
  readonly date: WorldDate;
  readonly calls: readonly SeenCall[];
  readonly witnesses: readonly Witness[];
}

/**
 * At game end: every witness sees every game-management call with a truth view. One uniform per witness and call
 * from stream `career.relationships.judgment` (scope: game, decision, witness), so the same game gives the same records.
 * Returns the number of events applied.
 */
export function recordGameJudgments(world: LiveWorld, g: GameJudgments): number {
  const records: Record<string, players.RelationshipRecord> = { ...relationshipStore(world).records };
  const calls = g.calls.map((c) => ({ c, edge: trueEdge(c.truth, c.chosen) })).filter((x): x is { c: SeenCall; edge: number } => x.edge !== null);
  let applied = 0;
  const witnesses = [...g.witnesses].sort((a, b) => a.personId - b.personId);
  for (const w of witnesses) {
    if (w.personId === g.coachId) continue;
    const k = keyOf(w.personId, g.coachId);
    let r = records[k] ?? players.newRecord({ holderId: w.personId, aboutId: g.coachId, coachPlayerRegard: w.coachRegard, season: g.season });
    for (const { c, edge } of calls) {
      const draw = stream(world.seed, STREAM_JUDGMENT, [ g.gameId, c.decisionId, w.personId]).uniform();
      r = players.seeJudgment(r, { edgeWp: edge, result: c.result, knowledge: w.knowledge, draw }, g.date, w.facets).record;
      applied++;
    }
    records[k] = r;
  }
  world.systemState.set(RELATIONSHIPS_KEY, { records } satisfies RelationshipStore);
  return applied;
}
