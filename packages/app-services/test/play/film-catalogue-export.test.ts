// A career file carries its league film catalogue (Marlon 2026-11-30: film of every game in the save). The parts
// live beside the save on the platform's shelf, so the export copies them into the file and the import puts them
// back on the shelf; a platform without a shelf keeps them in the save's own table.
import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { SqlJsDriver, type SqlDriver } from '@gm/store';
import { WorldService, type FilmShelf, type Platform } from '../../src/index.ts';
import { hasShelfTable, shelfFor, sqlShelf } from '../../src/play/film-catalogue.ts';

class MemoryPlatform implements Platform {
  readonly kind = 'headless' as const;
  files = new Map<string, Uint8Array>();
  film = new Map<string, Map<string, Uint8Array>>();
  constructor(withShelf: boolean) { if (!withShelf) (this as { filmShelf?: FilmShelf }).filmShelf = undefined; }
  async openSave(name: string, create: boolean): Promise<SqlDriver> {
    const f = this.files.get(name);
    if (create && f) throw new Error('exists');
    if (!create && !f) throw new Error('missing');
    return SqlJsDriver.open(await initSqlJs(), f);
  }
  async flushSave(name: string, d: SqlDriver) { this.files.set(name, await d.exportBytes!()); }
  async listSaves() { return [...this.files].map(([name, b]) => ({ name, sizeBytes: b.length })); }
  async deleteSave(name: string) { this.files.delete(name); this.film.delete(name); }
  async exportSave(name: string) { return this.files.get(name)!; }
  async importSave(name: string, b: Uint8Array) { this.files.set(name, b.slice()); }
  appVersion() { return 'test'; }
  filmShelf?: FilmShelf = {
    put: async (s, p, b) => { this.film.set(s, (this.film.get(s) ?? new Map()).set(p, b)); },
    get: async (s, p) => this.film.get(s)?.get(p) ?? null,
    parts: async (s) => [...(this.film.get(s)?.keys() ?? [])].sort(),
    remove: async (s, p) => { this.film.get(s)?.delete(p); },
  };
}

async function career(p: MemoryPlatform, name: string): Promise<void> {
  const d = await p.openSave(name, true);
  await d.exec('CREATE TABLE career (k TEXT PRIMARY KEY, v TEXT); INSERT INTO career VALUES (\'coach\', \'ours\');');
  await p.flushSave(name, d);
  await d.close();
}

describe('career file and the film catalogue', () => {
  it('carries the shelf parts out in the file and back onto the shelf, leaving the save unchanged', async () => {
    const p = new MemoryPlatform(true);
    await career(p, 'mine');
    const before = p.files.get('mine')!.slice();
    const shelf = shelfFor(p.filmShelf!, 'mine');
    await shelf.put('2026.season', new Uint8Array([1, 2, 3]));
    await shelf.put('2027.w01', new Uint8Array([4, 5]));

    const file = await WorldService.exportCareer(p, 'mine');
    expect(p.files.get('mine')).toEqual(before);
    expect([...p.files.keys()]).toEqual(['mine']);
    const inFile = await SqlJsDriver.open(await initSqlJs(), file);
    expect(await sqlShelf(inFile).parts()).toEqual(['2026.season', '2027.w01']);

    const q = new MemoryPlatform(true);
    await WorldService.importCareer(q, 'theirs', file);
    const back = shelfFor(q.filmShelf!, 'theirs');
    expect(await back.parts()).toEqual(['2026.season', '2027.w01']);
    expect(await back.get('2027.w01')).toEqual(new Uint8Array([4, 5]));
    const saved = await q.openSave('theirs', false);
    expect(await hasShelfTable(saved)).toBe(false);
    expect(await saved.all('SELECT v FROM career')).toEqual([{ v: 'ours' }]);
  });

  it('keeps the table in the save on a platform without a shelf, and a save with no film exports as it is', async () => {
    const p = new MemoryPlatform(true);
    await career(p, 'mine');
    expect(await WorldService.exportCareer(p, 'mine')).toEqual(p.files.get('mine'));

    const desk = new MemoryPlatform(false);
    await career(desk, 'd');
    const d = await desk.openSave('d', false);
    await sqlShelf(d).put('2026.season', new Uint8Array([9]));
    await desk.flushSave('d', d);
    const file = await WorldService.exportCareer(desk, 'd');
    await WorldService.importCareer(desk, 'd2', file);
    const back = await desk.openSave('d2', false);
    expect(await sqlShelf(back).get('2026.season')).toEqual(new Uint8Array([9]));
  });
});
