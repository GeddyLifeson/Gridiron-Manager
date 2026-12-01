// The live world in the .gmsave (P5): a career year written through WorldService survives the file being
// closed and reopened with the same world hash, plays on the same way, and a tampered save is refused.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import initSqlJs from 'sql.js';
import { SqlJsDriver, type SqlDriver } from '@gm/store';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { WorldService, type Platform } from '../../src/index.ts';
import { CareerYear, LIVE_WORLD_BLOB_TABLE, LIVE_WORLD_TABLE, readCareerYear, writeCareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

class MemoryPlatform implements Platform {
  readonly kind = 'headless' as const;
  files = new Map<string, Uint8Array>();
  async openSave(name: string, create: boolean): Promise<SqlDriver> {
    const SQL = await initSqlJs();
    const f = this.files.get(name);
    if (create && f) throw new Error('exists');
    if (!create && !f) throw new Error('missing');
    return SqlJsDriver.open(SQL, f);
  }
  async flushSave(name: string, d: SqlDriver) { this.files.set(name, await d.exportBytes!()); }
  async listSaves() { return [...this.files].map(([name, b]) => ({ name, sizeBytes: b.length })); }
  async deleteSave(name: string) { this.files.delete(name); }
  async exportSave(name: string) { return this.files.get(name)!; }
  async importSave(name: string, b: Uint8Array) { this.files.set(name, b); }
  appVersion() { return 'test'; }
}

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee02', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

describe('live world in the save file', () => {
  it('writes the career year into the .gmsave, reopens it with the same world hash, and plays on alike', async () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
    for (let i = 0; i < 2; i++) y.delegateWeek();

    const p = new MemoryPlatform();
    const svc = await WorldService.newCareer(p, { saveName: 'c', masterSeedHex: '00000000c0ffee02', startSeasonYear: 2026 });
    expect(await svc.liveWorldMeta()).toBeNull();
    expect(await svc.loadCareerYear({ content: CONTENT, games: doubleGames })).toBeNull();
    const meta = await svc.saveCareerYear(y);
    expect(meta.worldHash).toBe(y.view().worldHash);
    expect(meta.seasonYear).toBe(2026);
    await svc.close();

    // Reopen from the bytes alone; the command log still replays.
    const svc2 = await WorldService.load(p, 'c');
    expect((await svc2.verify()).ok).toBe(true);
    expect(await svc2.liveWorldMeta()).toEqual(meta);
    const back = (await svc2.loadCareerYear({ content: CONTENT, games: doubleGames }))!;
    expect(back.view().worldHash).toBe(y.view().worldHash);
    y.delegateWeek(); back.delegateWeek();
    expect(back.view().worldHash).toBe(y.view().worldHash);

    // Writing again replaces the copy.
    const meta2 = await svc2.saveCareerYear(back);
    expect(meta2.worldWeek).toBe(meta.worldWeek + 1);
    await svc2.close();

    // Version 2: world chunks are stored compressed, and they are much smaller than their JSON.
    const SQL = await initSqlJs();
    const db = new SQL.Database(p.files.get('c'));
    const plainWorld = db.exec(`SELECT COUNT(*) FROM ${LIVE_WORLD_TABLE} WHERE part LIKE 'world:%'`)[0]!.values[0]![0];
    expect(plainWorld).toBe(0);
    // The season's book callers are in the file: without them a reloaded season calls from the starter book and drifts.
    const callerRows = db.exec(`SELECT COUNT(*) FROM ${LIVE_WORLD_TABLE} WHERE part = 'bookCallers'`)[0]!.values[0]![0];
    expect(callerRows).toBe(1);
    const [stored, raw] = db.exec(`SELECT SUM(length(blob)), SUM(raw_len) FROM ${LIVE_WORLD_BLOB_TABLE}`)[0]!.values[0]! as number[];
    expect(stored! * 3).toBeLessThan(raw!);

    // A version 1 save (every part plain JSON in one table) still opens with the same world.
    const v1 = new SQL.Database(p.files.get('c'));
    const rows = await (await p.openSave('c', false)).all<{ part: string }>(`SELECT part FROM ${LIVE_WORLD_BLOB_TABLE}`);
    const svc4 = await WorldService.load(p, 'c');
    const y4 = (await svc4.loadCareerYear({ content: CONTENT, games: doubleGames }))!;
    await svc4.close();
    const plain = new Map<string, string>();
    for (const r of rows) {
      const blob = v1.exec(`SELECT blob FROM ${LIVE_WORLD_BLOB_TABLE} WHERE part = ?`, [r.part])[0]!.values[0]![0] as Uint8Array;
      const { gunzipSync } = await import('node:zlib');
      plain.set(r.part, gunzipSync(blob).toString('utf8'));
    }
    v1.run(`DROP TABLE ${LIVE_WORLD_BLOB_TABLE}`);
    for (const [part, json] of plain) v1.run(`INSERT INTO ${LIVE_WORLD_TABLE} (part, json) VALUES (?, ?)`, [part, json]);
    const m1 = JSON.parse(String(v1.exec(`SELECT json FROM ${LIVE_WORLD_TABLE} WHERE part = 'meta'`)[0]!.values[0]![0]));
    v1.run(`UPDATE ${LIVE_WORLD_TABLE} SET json = ? WHERE part = 'meta'`, [JSON.stringify({ ...m1, version: 1 })]);
    p.files.set('v1', v1.export());
    const svc5 = await WorldService.load(p, 'v1');
    expect((await svc5.loadCareerYear({ content: CONTENT, games: doubleGames }))!.view().worldHash).toBe(y4.view().worldHash);
    await svc5.close();

    // A save whose world does not match its recorded hash is refused.
    const m = JSON.parse(String(db.exec(`SELECT json FROM ${LIVE_WORLD_TABLE} WHERE part = 'meta'`)[0]!.values[0]![0]));
    db.run(`UPDATE ${LIVE_WORLD_TABLE} SET json = ? WHERE part = 'meta'`, [JSON.stringify({ ...m, worldHash: 'not-the-hash' })]);
    p.files.set('c', db.export());
    const svc3 = await WorldService.load(p, 'c');
    await expect(svc3.loadCareerYear({ content: CONTENT, games: doubleGames })).rejects.toThrow(/hashes/);
    await svc3.close();
  }, 600_000);

  it('keeps the user\'s draft board and signing list, and every part the career year saves, across a save and reload', async () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
    const yr = world.date.seasonYear;
    const ids = [...world.people.keys()].slice(0, 5);
    y.offseason.setList('draft', yr, [ids[0]!, ids[1]!, ids[2]!]);
    y.offseason.setList('signings', yr, [ids[3]!, ids[4]!]);

    const p = new MemoryPlatform();
    const svc = await WorldService.newCareer(p, { saveName: 'o', masterSeedHex: '00000000c0ffee02', startSeasonYear: 2026 });
    await svc.saveCareerYear(y);
    await svc.close();

    const svc2 = await WorldService.load(p, 'o');
    const back = (await svc2.loadCareerYear({ content: CONTENT, games: doubleGames }))!;
    await svc2.close();
    expect(back.offseason.list('draft', yr)).toEqual([ids[0], ids[1], ids[2]]);
    expect(back.offseason.list('signings', yr)).toEqual([ids[3], ids[4]]);
    expect(back.save().offseason).toEqual(y.save().offseason);
    // Any part CareerYear.save() returns must come back: a part the save file leaves out is lost on reload.
    const keys = (s: object): string[] => Object.entries(s).filter(([, v]) => v !== undefined).map(([k]) => k).sort();
    expect(keys(back.save())).toEqual(keys(y.save()));
  }, 600_000);

  it('opens quickly by checking the stored bytes, and still refuses a damaged part', async () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
    const p = new MemoryPlatform();
    const svc = await WorldService.newCareer(p, { saveName: 'q', masterSeedHex: '00000000c0ffee02', startSeasonYear: 2026 });
    await svc.saveCareerYear(y);
    await svc.close();
    const SQL = await initSqlJs();
    const db = new SQL.Database(p.files.get('q'));
    // Parts are written with a checksum (gzip), so the quick open can trust the bytes it reads.
    expect(db.exec(`SELECT DISTINCT codec FROM ${LIVE_WORLD_BLOB_TABLE}`)[0]!.values.flat()).toEqual(['gzip']);

    // The quick open skips the whole-world hash, which is most of a big career's load time, and gives the same world.
    const svc2 = await WorldService.load(p, 'q');
    const back = (await svc2.loadCareerYear({ content: CONTENT, games: doubleGames }, { worldCheck: false }))!;
    await svc2.close();
    expect(back.view().worldHash).toBe(y.view().worldHash);

    // One stored byte changed (the part's checksum): refused, with no world hash to catch it.
    const [part, blob] = db.exec(`SELECT part, blob FROM ${LIVE_WORLD_BLOB_TABLE} ORDER BY length(blob) DESC LIMIT 1`)[0]!.values[0]! as [string, Uint8Array];
    const bad = Uint8Array.from(blob); bad[bad.length - 5]! ^= 0xff;
    db.run(`UPDATE ${LIVE_WORLD_BLOB_TABLE} SET blob = ? WHERE part = ?`, [bad, part]);
    p.files.set('q2', db.export());
    const svc3 = await WorldService.load(p, 'q2');
    await expect(svc3.loadCareerYear({ content: CONTENT, games: doubleGames }, { worldCheck: false })).rejects.toThrow(/does not decode/);
    await svc3.close();

    // An older save's parts carry no checksum (deflate-raw), so its open still checks the whole world.
    const { gunzipSync, deflateRawSync } = await import('node:zlib');
    const old = new SQL.Database(p.files.get('q'));
    for (const [pt, b] of old.exec(`SELECT part, blob FROM ${LIVE_WORLD_BLOB_TABLE}`)[0]!.values as [string, Uint8Array][]) {
      old.run(`UPDATE ${LIVE_WORLD_BLOB_TABLE} SET codec = 'deflate-raw', blob = ? WHERE part = ?`, [deflateRawSync(gunzipSync(b)), pt]);
    }
    const m = JSON.parse(String(old.exec(`SELECT json FROM ${LIVE_WORLD_TABLE} WHERE part = 'meta'`)[0]!.values[0]![0]));
    old.run(`UPDATE ${LIVE_WORLD_TABLE} SET json = ? WHERE part = 'meta'`, [JSON.stringify({ ...m, worldHash: '0'.repeat(16) })]);
    p.files.set('q3', old.export());
    const svc4 = await WorldService.load(p, 'q3');
    await expect(svc4.loadCareerYear({ content: CONTENT, games: doubleGames }, { worldCheck: false })).rejects.toThrow(/hashes/);
    await svc4.close();

    // The app's save skips the whole-world hash (most of a big career's save time): the gzip parts carry the check,
    // the world reopens the same even with the full check asked for, and without checksums it is refused.
    const svc5 = await WorldService.load(p, 'q');
    expect((await svc5.saveCareerYear(y, { worldHash: false })).worldHash).toBe('');
    await svc5.close();
    const svc6 = await WorldService.load(p, 'q');
    expect((await svc6.loadCareerYear({ content: CONTENT, games: doubleGames }))!.view().worldHash).toBe(y.view().worldHash);
    await svc6.close();
    const noHash = new SQL.Database(p.files.get('q'));
    for (const [pt, b] of noHash.exec(`SELECT part, blob FROM ${LIVE_WORLD_BLOB_TABLE}`)[0]!.values as [string, Uint8Array][]) {
      noHash.run(`UPDATE ${LIVE_WORLD_BLOB_TABLE} SET codec = 'deflate-raw', blob = ? WHERE part = ?`, [deflateRawSync(gunzipSync(b)), pt]);
    }
    p.files.set('q4', noHash.export());
    const svc7 = await WorldService.load(p, 'q4');
    await expect(svc7.loadCareerYear({ content: CONTENT, games: doubleGames })).rejects.toThrow(/no world hash/);
    await svc7.close();
  }, 600_000);
  it('keeps the people in columns, rewrites only the chunks whose people changed, and reopens the same world', async () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
    y.delegateWeek();
    const SQL = await initSqlJs();
    const d = await SqlJsDriver.open(SQL);
    // Count the blob rows each write puts in.
    const inserted: string[] = [];
    const spy: SqlDriver = { ...d, exec: (q) => d.exec(q), all: (q, p) => d.all(q, p), close: () => d.close(),
      transaction: (st) => { for (const s of st) if (s.sql.startsWith(`INSERT OR REPLACE INTO ${LIVE_WORLD_BLOB_TABLE}`)) inserted.push(String(s.params![0])); return d.transaction(st); } };
    await writeCareerYear(spy, y);
    const chunks = inserted.filter((p) => p.startsWith('world:people:')).length;
    expect(chunks).toBe(Math.ceil(world.people.size / 500));
    // The rating maps are stored as one list of numbers per chunk, not as keyed maps.
    const first = JSON.parse(new TextDecoder().decode((await import('node:zlib')).gunzipSync((await d.all<{ blob: Uint8Array }>(`SELECT blob FROM ${LIVE_WORLD_BLOB_TABLE} WHERE part = 'world:people:0'`))[0]!.blob)));
    expect(Object.keys(first)).toEqual(['shapes', 'rows', 'vals']);
    expect(first.vals.length).toBeGreaterThan(1000);

    // Nothing changed: no people chunk is written again. One person changed: only his chunk.
    inserted.length = 0;
    await writeCareerYear(spy, y);
    expect(inserted.filter((p) => p.startsWith('world:people:'))).toEqual([]);
    const ids = [...world.people.keys()];
    const id = ids[ids.length - 1]!;
    world.people.set(id, { ...world.people.get(id)!, hometown: 'Elsewhere, KS' });
    inserted.length = 0;
    await writeCareerYear(spy, y);
    expect(inserted.filter((p) => p.startsWith('world:people:'))).toEqual([`world:people:${Math.floor((ids.length - 1) / 500)}`]);

    // Reopened (the gzip parts checked, then the whole world hash asked for too): the same world, packed ratings included.
    const back = (await readCareerYear(d, { content: CONTENT, games: doubleGames }))!;
    expect(back.view().worldHash).toBe(y.view().worldHash);
    expect(back.world.people.get(id)!.hometown).toBe('Elsewhere, KS');
    const player = [...back.world.people.values()].find((p) => p.playing)!;
    expect(player.playing!.attributes).toEqual(world.people.get(player.id)!.playing!.attributes);
    // A save that played on after the reopen writes only what changed again, and plays on alike.
    back.delegateWeek(); y.delegateWeek();
    await writeCareerYear(d, back);
    expect((await readCareerYear(d, { content: CONTENT, games: doubleGames }))!.view().worldHash).toBe(y.view().worldHash);
    await d.close();
  }, 600_000);
});
