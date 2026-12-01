// Speed audit (2026-12-01): times the steps the desktop app takes to open a career save, save it and move a step,
// on a copy of a real save, with Node's built-in SQLite (the desktop shell's native SQLite stand-in).
//   npx tsx packages/app-services/test/play/tools/speed-audit.ts <dir with .gmsave> <name> [--steps=N]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import type { SqlDriver, SqlParam, SqlStatement } from '@gm/store';
import { snapshot } from '@gm/store';
import { WorldService, type Platform, type SaveListing } from '../../../src/index.ts';
import { readCareerYear, writeCareerYear } from '../../../src/play/index.ts';

interface Stmt { run(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] }
interface Db { exec(sql: string): void; prepare(sql: string): Stmt; close(): void }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { DatabaseSync } = (process as any).getBuiltinModule('node:sqlite') as { DatabaseSync: new (p: string) => Db };
class Native implements SqlDriver {
  constructor(private readonly db: Db) {}
  async exec(sql: string) { this.db.exec(sql); }
  async transaction(st: readonly SqlStatement[]) {
    this.db.exec('BEGIN IMMEDIATE');
    try { for (const s of st) this.db.prepare(s.sql).run(...((s.params ?? []) as SqlParam[])); this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  async all<T>(sql: string, p: readonly SqlParam[] = []) { return this.db.prepare(sql).all(...p) as T[]; }
  async close() { this.db.close(); }
}
const dir = resolvePath(process.argv[2]!);
const name = process.argv[3]!;
const platform: Platform = {
  kind: 'desktop',
  async openSave(n: string) { return new Native(new DatabaseSync(join(dir, `${n}.gmsave`))); },
  async flushSave() {},
  async listSaves(): Promise<SaveListing[]> { return readdirSync(dir).filter((f) => f.endsWith('.gmsave')).map((f) => ({ name: f.slice(0, -7), sizeBytes: statSync(join(dir, f)).size })); },
  async deleteSave() { throw new Error('no'); },
  async exportSave() { throw new Error('no'); },
  async importSave() { throw new Error('no'); },
  appVersion: () => 'audit',
} as unknown as Platform;

const ROOT = resolvePath(import.meta.dirname, '../../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const content = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const rows: [string, number][] = [];
async function time<T>(label: string, f: () => Promise<T> | T): Promise<T> {
  const t = performance.now();
  const r = await f();
  const ms = performance.now() - t;
  rows.push([label, ms]);
  console.log(`${label.padEnd(44)} ${(ms / 1000).toFixed(2).padStart(7)} s   heap ${(process.memoryUsage().heapUsed / 2 ** 20).toFixed(0)} MB`);
  return r;
}
const svc = await time('load: WorldService.load (migrate + verify)', () => WorldService.load(platform, name));
await time('load: loadDesk', () => svc.loadDesk());
await time('load: liveWorldMeta', () => svc.liveWorldMeta());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const driver = (svc as any).driver as SqlDriver;
await time('load: read blobs only (SQL)', () => driver.all('SELECT part, codec, raw_len, blob FROM live_world_blobs'));
const y = (await time('load: readCareerYear (no world hash)', () => readCareerYear(driver, { content }, { worldCheck: false })))!;
await time('load: loadFilm', () => svc.loadFilm());
await time('load: film catalogue open', async () => { const c = svc.filmCatalogue(); return c; });
await time('view(): world hash etc', () => y.view());
const s = await time('save: y.save() (pack world)', () => y.save());
await time('save: writeCareerYear (gzip, no hash)', () => writeCareerYear(driver, y, snapshot.gzipCodec() ?? snapshot.defaultCodec(), { worldHash: false }));
const steps = Number(process.argv.find((a) => a.startsWith('--steps='))?.slice(8) ?? '0');
for (let i = 0; i < steps; i++) await time(`step ${i + 1}: delegateWeek`, () => y.delegateWeek());
console.log(JSON.stringify(rows));
await svc.close();
