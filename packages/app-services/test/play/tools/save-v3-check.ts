// Checks the version 3 live world save on a real career (speed audit 2026-12-01): opens the save, writes it in the
// new format, reopens it and compares the world hash; then changes a few people, writes again (only the changed
// chunks), reopens and compares again; with --step also after a real step. Prints times.
//   npx tsx packages/app-services/test/play/tools/save-v3-check.ts <file.gmsave> [--step]
import { copyFileSync, readFileSync, statSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import type { SqlDriver, SqlParam, SqlStatement } from '@gm/store';
import { readCareerYear, writeCareerYear } from '../../../src/play/index.ts';

interface Db { exec(sql: string): void; prepare(sql: string): { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] }; close(): void }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite') as { DatabaseSync: new (p: string) => Db };
const open = (f: string): SqlDriver => {
  const db = new DatabaseSync(f);
  return {
    async exec(sql) { db.exec(sql); },
    async transaction(st: readonly SqlStatement[]) { db.exec('BEGIN'); try { for (const s of st) db.prepare(s.sql).run(...((s.params ?? []) as SqlParam[])); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
    async all<T>(sql: string, p: readonly SqlParam[] = []) { return db.prepare(sql).all(...p) as T[]; },
    async close() { db.close(); },
  };
};
const ROOT = resolvePath(import.meta.dirname, '../../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const content = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const src = resolvePath(process.argv[2]!);
const work = `${src}.v3check`;
copyFileSync(src, work);
const sec = (t: number) => `${((performance.now() - t) / 1000).toFixed(2)} s`;
let t = performance.now();
const d = open(work);
const y = (await readCareerYear(d, { content }, { worldCheck: false }))!;
console.log(`open (old format) ${sec(t)}`);
t = performance.now();
const h0 = y.view().worldHash;
console.log(`world hash ${h0} ${sec(t)}`);
t = performance.now();
await writeCareerYear(d, y, undefined, { worldHash: false });
console.log(`write v3 (full) ${sec(t)}, file ${(statSync(work).size / 1e6).toFixed(1)} MB`);
const reopen = async (label: string, want: string) => {
  const d2 = open(work);
  const t2 = performance.now();
  const y2 = (await readCareerYear(d2, { content }, { worldCheck: false }))!;
  const ms = sec(t2);
  const h = y2.view().worldHash;
  console.log(`${label}: open ${ms}, hash ${h} ${h === want ? 'SAME' : `DIFFERENT (want ${want})`}`);
  await d2.close();
  if (h !== want) process.exitCode = 1;
};
await reopen('reopen v3', h0);
t = performance.now();
await writeCareerYear(d, y, undefined, { worldHash: false });
console.log(`write v3 again, nothing changed ${sec(t)}`);
// A few people change (a new record each, as every world system does).
const ids = [...y.world.people.keys()].filter((_, i) => i % 9973 === 5);
for (const id of ids) { const p = y.world.people.get(id)!; y.world.people.set(id, { ...p, hometown: `${p.hometown ?? ''} (moved)` }); }
const h1 = y.view().worldHash;
t = performance.now();
await writeCareerYear(d, y, undefined, { worldHash: false });
console.log(`write v3 after ${ids.length} people changed ${sec(t)}`);
await reopen('reopen after change', h1);
if (process.argv.includes('--step')) {
  t = performance.now();
  y.delegateWeek();
  console.log(`step ${sec(t)}`);
  const h2 = y.view().worldHash;
  t = performance.now();
  await writeCareerYear(d, y, undefined, { worldHash: false });
  console.log(`write v3 after the step ${sec(t)}`);
  await reopen('reopen after step', h2);
}
await d.close();
