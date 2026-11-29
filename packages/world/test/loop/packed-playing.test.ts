// Packed rating blocks (packed-playing.ts): storage only. Every reader sees the same keys, order and values,
// and the world hash does not change.
import { describe, expect, it } from 'vitest';
import { deserialize, serialize } from 'node:v8';
import type { PersonRecord, PlayingBlock } from '@gm/schema';
import { history } from '@gm/league';
import { NAMES, loop, setup, trimmed } from '../fixtures.ts';
import { isPackedPlaying, packPlaying } from '../../src/loop/packed-playing.ts';
import { PeopleTable } from '../../src/loop/people-table.ts';

const plainCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function somePlayer(): PersonRecord {
  const w = loop.createWorld({ setup: setup(), content: trimmed(), names: NAMES });
  return [...w.people.values()].find((p) => p.playing !== undefined)!;
}

describe('packed rating blocks', () => {
  it('keep every key, its order and every value bit for bit', () => {
    const p = plainCopy(somePlayer().playing!);
    const tricky: PlayingBlock = { ...p, hidden: { ...p.hidden, 'test.negZero': -0, 'test.tiny': 5e-324, 'test.big': 1.7976931348623157e308 } };
    const packed = packPlaying(tricky);
    expect(isPackedPlaying(packed)).toBe(true);
    expect(isPackedPlaying(tricky)).toBe(false);
    expect(Object.keys(packed)).toEqual(Object.keys(tricky));
    for (const k of ['attributes', 'ceilings', 'hidden'] as const) {
      expect(Object.keys(packed[k])).toEqual(Object.keys(tricky[k]));
      for (const [key, v] of Object.entries(tricky[k])) expect(Object.is(packed[k][key], v)).toBe(true);
    }
    expect(JSON.stringify(packed)).toBe(JSON.stringify(tricky));
    expect(history.chainHash(history.EMPTY_SEASON_HASH, packed)).toBe(history.chainHash(history.EMPTY_SEASON_HASH, tricky));
  });

  it('arrive as plain data through structured clone, node:v8 and spread', () => {
    const p = plainCopy(somePlayer().playing!);
    const packed = packPlaying(p);
    for (const copy of [structuredClone(packed), deserialize(serialize(packed)) as PlayingBlock, { ...packed }]) {
      expect(isPackedPlaying(copy)).toBe(false);
      expect(JSON.stringify(copy)).toBe(JSON.stringify(p));
    }
  });

  it('hand out frozen maps, so an in-place write fails instead of depending on a cache', () => {
    const packed = packPlaying(plainCopy(somePlayer().playing!));
    expect(Object.isFrozen(packed.attributes)).toBe(true);
    const k = Object.keys(packed.attributes)[0]!;
    expect(() => { (packed.attributes as Record<string, number>)[k] = 1; }).toThrow();
  });

  it('leave a block with a non-number value as it is', () => {
    const p = plainCopy(somePlayer().playing!);
    const odd = { ...p, hidden: { ...p.hidden, bad: 'x' as unknown as number } };
    expect(packPlaying(odd)).toBe(odd);
  });

  it('are what the people table stores, and the world hash is the same with or without them', () => {
    const w = loop.createWorld({ setup: setup(), content: trimmed(), names: NAMES });
    const id = [...w.people.keys()].find((i) => w.people.get(i)!.playing)!;
    expect(isPackedPlaying(w.people.get(id)!.playing)).toBe(true);
    const hash = loop.worldHash(w);
    // A plain Map of plain records (every block rebuilt) hashes the same.
    const plain = new Map([...w.people].map(([k, v]) => [k, plainCopy(v)]));
    let h1 = history.EMPTY_SEASON_HASH, h2 = history.EMPTY_SEASON_HASH;
    for (const k of [...plain.keys()].sort((a, b) => a - b)) { h1 = history.chainHash(h1, plain.get(k)); h2 = history.chainHash(h2, w.people.get(k)); }
    expect(h2).toBe(h1);
    const live = loop.unpackWorld(loop.packWorld(w));
    expect(loop.worldHash(live)).toBe(hash);
    // An update through set is packed again; the record's other fields are kept.
    const r = w.people.get(id)!;
    const attrs = { ...r.playing!.attributes };
    const k = Object.keys(attrs)[0]!;
    attrs[k] = attrs[k]! + 1;
    w.people.set(id, { ...r, playing: { ...r.playing!, attributes: attrs } });
    const back = w.people.get(id)!;
    expect(isPackedPlaying(back.playing)).toBe(true);
    expect(back.playing!.attributes[k]).toBe(attrs[k]);
    expect(Object.keys(back)).toEqual(Object.keys(r));
    // A cold (frozen) person thaws to the same data.
    const table = w.people as PeopleTable;
    table.freeze(id);
    expect(JSON.stringify(w.people.get(id))).toBe(JSON.stringify(back));
  });
});
