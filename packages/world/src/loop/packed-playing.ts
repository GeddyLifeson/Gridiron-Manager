// Compact storage for active players' rating blocks (playing.attributes, ceilings, hidden). A full history
// run holds tens of thousands of active players, each with about 430 numbers in three flat maps; as plain
// objects that is about 10 KB of heap a player (a slot and a boxed number per value), the biggest single
// part of the live world. Packed, the numbers sit in one array of doubles (8 bytes a value) and each block's key
// order is one shared list.
//
// This is storage only. A packed playing block is an object with the same own enumerable keys in the same
// order as the block it came from; the three maps are read through accessors that rebuild a frozen plain
// object with the exact keys and values (a double array keeps every value bit for bit, -0 included). JSON,
// canonical hashing, spread, Object.keys/entries, structured clone and node:v8 serialize all read through
// the accessors, so they see the same data, the world hash does not change, and a block sent to a worker
// or written to a checkpoint arrives as plain data. A small ring keeps recently rebuilt maps so repeated
// reads of one player do not rebuild them; rebuilt maps are frozen, so in-place writes throw instead of
// depending on what the ring still holds. Records in the people table are never changed in place (every
// update is a new record through `set`), which PeopleTable already relies on for cold people.
import type { PlayingBlock } from '@gm/schema';

type NumMap = Record<string, number>;
/**
 * The numbers of one block, in shape order. A plain array of numbers, which V8 keeps as unboxed doubles in
 * the heap (8 bytes a value, -0 kept); a typed array would put every player's numbers in a separate store
 * outside the heap, whose per-allocation cost ate most of the gain in a measured run.
 */
type Vals = number[];

/** One block's key order, shared by every player with the same keys. */
interface Shape {
  readonly keys: readonly string[];
  /** Builds the plain map from the packed values starting at an offset. */
  readonly build: (v: Vals, at: number) => NumMap;
}

/**
 * A builder for one key order. An object literal compiled once per shape is the fast way (about 2 us for 170
 * keys, against 8 to 30 us for keyed stores); where code generation is refused (a strict content security
 * policy), the loop of keyed stores gives the same object.
 */
function builderFor(keys: readonly string[]): (v: Vals, at: number) => NumMap {
  try {
    const body = `return {${keys.map((k, i) => `${JSON.stringify(k)}: v[at + ${i}]`).join(', ')}};`;
    return new Function('v', 'at', body) as (v: Vals, at: number) => NumMap;
  } catch {
    return (v, at) => {
      const o: NumMap = {};
      for (const k of keys) o[k] = v[at++]!;
      return o;
    };
  }
}

const BLOCKS = ['attributes', 'ceilings', 'hidden'] as const;
type BlockKey = (typeof BLOCKS)[number];
const BLOCK_SET: ReadonlySet<string> = new Set(BLOCKS);

/** Packed numbers of one playing block. */
class Packed {
  /** Index into the ring while any map is held there, else -1. */
  ring = -1;
  readonly hot: (NumMap | undefined)[] = [undefined, undefined, undefined];
  constructor(readonly values: Vals, readonly shapes: readonly Shape[], readonly offsets: readonly number[]) {}
}

const SLOT = Symbol('packedPlaying');

const shapes = new Map<string, Shape>();
const lastShape: (Shape | undefined)[] = [undefined, undefined, undefined];

function shapeOf(i: number, m: NumMap): Shape | undefined {
  const keys = Object.keys(m);
  for (const k of keys) if (typeof m[k] !== 'number' || !Number.isFinite(m[k]) || k === '__proto__') return undefined;
  const last = lastShape[i];
  if (last && last.keys.length === keys.length && last.keys.every((k, j) => k === keys[j])) return last;
  const id = keys.join('\u0000');
  let s = shapes.get(id);
  if (!s) {
    s = { keys: Object.freeze(keys), build: builderFor(keys) };
    shapes.set(id, s);
  }
  lastShape[i] = s;
  return s;
}

/** Rebuilt maps kept for repeated reads; a fixed number of packed blocks, oldest out first. */
const RING_SIZE = 8192;
const ring: (Packed | undefined)[] = new Array<Packed | undefined>(RING_SIZE).fill(undefined);
let ringAt = 0;

function thaw(p: Packed, i: number): NumMap {
  const held = p.hot[i];
  if (held) return held;
  const o = Object.freeze(p.shapes[i]!.build(p.values, p.offsets[i]!));
  if (p.ring < 0) {
    const old = ring[ringAt];
    if (old) { old.ring = -1; old.hot[0] = old.hot[1] = old.hot[2] = undefined; }
    ring[ringAt] = p;
    p.ring = ringAt;
    ringAt = (ringAt + 1) % RING_SIZE;
  }
  p.hot[i] = o;
  return o;
}

type Holder = { [SLOT]: Packed };
const getters: Record<BlockKey, (this: Holder) => NumMap> = {
  attributes() { return thaw(this[SLOT], 0); },
  ceilings() { return thaw(this[SLOT], 1); },
  hidden() { return thaw(this[SLOT], 2); },
};

/** True when the block is held packed. */
export function isPackedPlaying(p: unknown): boolean {
  return typeof p === 'object' && p !== null && SLOT in p;
}

/**
 * The block in packed form, or the block itself when it is packed already or does not fit (a missing map
 * or a non-number value). The packed block has the same own enumerable keys in the same order.
 */
export function packPlaying(p: PlayingBlock): PlayingBlock {
  if (isPackedPlaying(p)) return p;
  const src = p as unknown as Record<string, unknown>;
  const s: Shape[] = [];
  for (let i = 0; i < BLOCKS.length; i++) {
    const m = src[BLOCKS[i]!];
    if (!m || typeof m !== 'object' || Object.getPrototypeOf(m) !== Object.prototype) return p;
    const sh = shapeOf(i, m as NumMap);
    if (!sh) return p;
    s.push(sh);
  }
  const offsets = [0, s[0]!.keys.length, s[0]!.keys.length + s[1]!.keys.length];
  // Sized up front so the store has no growth slack.
  const values: Vals = new Array<number>(offsets[2]! + s[2]!.keys.length);
  for (let i = 0; i < BLOCKS.length; i++) {
    const m = src[BLOCKS[i]!] as NumMap;
    let at = offsets[i]!;
    for (const k of s[i]!.keys) values[at++] = m[k]!;
  }
  const out = {} as Record<string | symbol, unknown>;
  Object.defineProperty(out, SLOT, { value: new Packed(values, s, offsets), enumerable: false });
  for (const k of Object.keys(src)) {
    if (BLOCK_SET.has(k)) Object.defineProperty(out, k, { get: getters[k as BlockKey], enumerable: true, configurable: false });
    else out[k] = src[k];
  }
  return out as unknown as PlayingBlock;
}
