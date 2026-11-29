// The football desk and the play designer in a career save: the coach's playbook, the week's game plans and call
// sheets, the install board and the plays he drew, so a loaded career keeps every edit he made (Marlon, 2026-11-29).
// The desks hold Maps and Sets (playbook parts, words, versions), so the save tags them; anything that is not plain
// data (a function) is refused rather than dropped, so a save never quietly loses part of the coach's work.

export const DESK_SAVE_VERSION = 1;

type Tagged = { readonly $map: readonly (readonly [unknown, unknown])[] } | { readonly $set: readonly unknown[] };

/** A plain-JSON copy of a desk value: Maps and Sets become tagged arrays. Throws on a function. */
export function encodeDeskValue(v: unknown, path = '$'): unknown {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (v === undefined) return undefined;
  if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') throw new Error(`desk save: ${path} is not plain data`);
  if (v instanceof Map) return { $map: [...v.entries()].map(([k, x], i) => [encodeDeskValue(k, `${path}.key${i}`), encodeDeskValue(x, `${path}[${String(k)}]`)]) };
  if (v instanceof Set) return { $set: [...v].map((x, i) => encodeDeskValue(x, `${path}{${i}}`)) };
  if (Array.isArray(v)) return v.map((x, i) => encodeDeskValue(x, `${path}[${i}]`));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (k === '$map' || k === '$set') throw new Error(`desk save: ${path}.${k} uses a reserved key`);
    const e = encodeDeskValue(x, `${path}.${k}`);
    if (e !== undefined) out[k] = e;
  }
  return out;
}

/** Inverse of `encodeDeskValue`. */
export function decodeDeskValue(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(decodeDeskValue);
  const t = v as Tagged & Record<string, unknown>;
  if ('$map' in t && Array.isArray(t.$map)) return new Map(t.$map.map(([k, x]) => [decodeDeskValue(k), decodeDeskValue(x)]));
  if ('$set' in t && Array.isArray(t.$set)) return new Set(t.$set.map(decodeDeskValue));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(t)) out[k] = decodeDeskValue(x);
  return out;
}
