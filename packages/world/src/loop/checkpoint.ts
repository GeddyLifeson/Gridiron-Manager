// Checkpoint and resume for long history runs (the master data run, Marlon 2026-11-26): a reclaimed
// machine must not lose the seasons already played. Pure: `checkpointData` returns plain data (Maps and
// arrays kept as they are, so a structured-clone serializer such as node:v8 can write it byte for byte),
// and `restoreCheckpoint` writes it back into a freshly created world of the same setup.
//
// The restore is in place: every Map and array of the fresh world is cleared and refilled rather than
// replaced, because closures made at creation hold them (the event log's originOf reads the people Map,
// a lifecycle step holds the world). The event log is rebuilt from its rows with the world's own options,
// which re-runs every check and recomputes the season hashes. The gate is that a resumed run ends on the
// same deep world hash as an unbroken one.
import { history } from '@gm/league';
import type { WorldEvent } from '@gm/schema';
import { worldHash } from './order.ts';
import { PeopleTable } from './people-table.ts';
import type { LiveWorld } from './types.ts';

export const CHECKPOINT_VERSION = 1;

/** Fields made at creation that are not data, or are rebuilt rather than copied. */
const SKIP = new Set(['log', 'logOptions']);

export interface WorldCheckpoint {
  readonly version: number;
  readonly seedHex: string;
  readonly seasonYear: number;
  /** Deep world hash at the checkpoint; checked again after restore. */
  readonly worldHash: string;
  readonly fields: Record<string, unknown>;
  /** Log rows in order; a row of a packed season is its JSON text (league history `packBefore`). */
  readonly logRows: readonly (WorldEvent | string)[];
  /** Whatever the caller keeps beside the world (season counter, timing totals, step state outside the world). */
  readonly extra: unknown;
}

export function checkpointData(world: LiveWorld, seedHex: string, extra: unknown = null): WorldCheckpoint {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(world)) if (!SKIP.has(k)) fields[k] = v;
  // Cold people and packed log rows travel as their text, so a checkpoint never thaws the whole world at once.
  if (world.people instanceof PeopleTable) fields['people'] = new Map(world.people.rawEntries());
  return { version: CHECKPOINT_VERSION, seedHex, seasonYear: world.date.seasonYear, worldHash: worldHash(world), fields, logRows: world.log.rawRows(), extra };
}

function isPlain(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object') return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

/** Write `src` into `dst` keeping `dst`'s own containers. Returns the value to store when `dst` cannot be kept. */
function fill(dst: unknown, src: unknown, consume = false): unknown {
  if (dst instanceof PeopleTable && src instanceof Map) {
    dst.clear();
    // Consuming drops each source entry once copied, so the decoded people and the restored table are not
    // both held whole (deleting the entry being visited is safe while iterating a Map).
    for (const [k, v] of src) { dst.setRaw(k, v); if (consume) src.delete(k); }
    return dst;
  }
  if (dst instanceof Map && src instanceof Map) {
    dst.clear();
    for (const [k, v] of src) { dst.set(k, v); if (consume) src.delete(k); }
    return dst;
  }
  if (dst instanceof Set && src instanceof Set) {
    dst.clear();
    for (const v of src) dst.add(v);
    return dst;
  }
  if (Array.isArray(dst) && Array.isArray(src) && !Object.isFrozen(dst)) {
    dst.length = 0;
    for (const v of src) dst.push(v);
    return dst;
  }
  if (isPlain(dst) && isPlain(src) && !Object.isFrozen(dst)) {
    for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k];
    for (const [k, v] of Object.entries(src)) dst[k] = fill(dst[k], v);
    return dst;
  }
  return src;
}

/**
 * Restore a checkpoint into `fresh`, a world just made by createWorld with the same setup, content and
 * options as the checkpointed one. Throws when the seed differs or the restored hash does not match.
 */
export function restoreCheckpoint(fresh: LiveWorld, cp: WorldCheckpoint, seedHex: string, opts: { consume?: boolean } = {}): LiveWorld {
  if (cp.version !== CHECKPOINT_VERSION) throw new Error(`checkpoint version ${cp.version} is not ${CHECKPOINT_VERSION}`);
  if (cp.seedHex !== seedHex) throw new Error(`checkpoint seed ${cp.seedHex} is not the run's seed ${seedHex}`);
  const w = fresh as unknown as Record<string, unknown>;
  const fieldKeys = Object.keys(cp.fields);
  for (const k of Object.keys(w)) if (!SKIP.has(k) && !fieldKeys.includes(k)) throw new Error(`checkpoint has no field ${k}`);
  // `consume` (for multi-GB checkpoints): `cp` is emptied as it is restored, so the decoded checkpoint and
  // the restored world are never both held whole. Storage only: the restored world and its hash are the same.
  const fields = cp.fields as Record<string, unknown>;
  for (const k of fieldKeys) {
    w[k] = fill(w[k], fields[k], opts.consume === true);
    if (opts.consume) delete fields[k];
  }
  // Rows that were packed at the checkpoint (any text row) are packed again as the log refills (storage only).
  const packed = cp.logRows.some((r) => typeof r === 'string');
  fresh.log = history.EventLog.fromRows(cp.logRows, fresh.logOptions, packed ? fresh.date.seasonYear - 1 : undefined);
  if (opts.consume) (cp.logRows as unknown[]).length = 0;
  const h = worldHash(fresh);
  if (h !== cp.worldHash) throw new Error(`checkpoint restore gave world hash ${h}, not ${cp.worldHash}`);
  return fresh;
}
