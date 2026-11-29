// Older saves upgrade on load (P5.5.1): a phase 0 save (format 1, written by SaveStore the way the game
// wrote every career before the save core) opens in this build, keeps its world, its hash proof and its
// career tables, and leaves the original bytes beside it as a backup.
import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import {
  stateHash, chainNext, canonicalBytes, bytesHash, CHAIN_GENESIS,
} from '@gm/engine-core';
import { applyCommand, emptyWorld, isCheckpoint } from '@gm/league';
import { RULE_SET_FILES, LEAGUE_RULES_IDS } from '@gm/rules-data';
import { DUMMY_PARAMETER_SET, ENGINE_VERSION } from '@gm/engine-game';
import { CommandEnvelope, type SaveHeader, type WorldState } from '@gm/schema';
import { SaveStore, SqlJsDriver, save as saveCore, migrations, type SqlDriver } from '@gm/store';
import { WorldService, SaveLoadError, migrationBackupName, type Platform } from '../src/index.ts';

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
  async importSave(name: string, b: Uint8Array) { this.files.set(name, b.slice()); }
  appVersion() { return 'test'; }
}

/** Writes a career exactly as the phase 0 WorldService did (format 1), with a desk row and some days played. */
async function phase0Save(p: MemoryPlatform, name: string, days: readonly number[]): Promise<{ hash: string; chainHead: string }> {
  const driver = SqlJsDriver.open(await initSqlJs());
  const content = RULE_SET_FILES.map((f) => ({ id: `ruleset:${f.ruleset_id}`, kind: 'ruleset', hash: bytesHash(canonicalBytes(f)), body: f }));
  let header: SaveHeader = {
    saveFormatVersion: 1, engineVersion: ENGINE_VERSION, parameterSetVersion: DUMMY_PARAMETER_SET, masterSeed: '00000000000000ba',
    generatorOptions: { worldSize: 'small', careerRecipe: '{"rerun":0}' },
    contentManifest: content.map((c) => ({ packId: c.id, version: '2026', hash: c.hash })),
    ruleSets: [], settings: { worldSize: 'small', retentionProfile: 'standard' }, certified: true,
    calendar: { seasonYear: 2026, dayIndex: 0 }, userPersonId: 501, userJob: 'entry', summary: 'Pat Doe, Harbor State, 2026',
    hashChainHead: CHAIN_GENESIS, createdWith: 'old build', lastWrittenWith: 'old build',
  };
  let world: WorldState = emptyWorld();
  const store = await SaveStore.create(driver, header, world, content);
  await store.writeSnapshot('creation', 0, stateHash(world), world);
  let head = CHAIN_GENESIS;
  const commands: [string, unknown][] = [
    ['CreateWorld', { masterSeedHex: '00000000000000ba', startSeasonYear: 2026, competitions: [
      { name: 'College', level: 'college', ruleSetId: 'college_2026', leagueRulesId: LEAGUE_RULES_IDS[1] },
      { name: 'Pro', level: 'pro', ruleSetId: 'pro_2026', leagueRulesId: LEAGUE_RULES_IDS[0] },
    ] }],
    ...days.map((d): [string, unknown] => ['AdvanceDay', { days: d }]),
  ];
  let seq = 1;
  for (const [type, payload] of commands) {
    const cmd = CommandEnvelope.parse({ id: seq, type, actor: { personId: null, job: 'system' }, worldTime: world.calendar, payload, schemaVersion: 1 });
    const r = applyCommand(world, cmd);
    if (!r.ok) throw new Error(r.reason);
    const h = stateHash(r.world);
    let checkpoint;
    if (isCheckpoint(type)) {
      const next = chainNext({ prev: head, stateHash: h, logSequence: seq, engineVersion: ENGINE_VERSION, parameterSetVersion: DUMMY_PARAMETER_SET });
      checkpoint = { stateHash: h, head: next, prev: head, engineVersion: ENGINE_VERSION, parameterSetVersion: DUMMY_PARAMETER_SET };
      head = next;
    }
    header = { ...header, calendar: r.world.calendar, hashChainHead: head };
    await store.appendCommand(cmd, r.world, header, bytesHash(canonicalBytes(r.events)), checkpoint);
    world = r.world;
    seq += 1;
  }
  await driver.exec('CREATE TABLE IF NOT EXISTS career_desk (id INTEGER PRIMARY KEY, json TEXT NOT NULL)');
  await driver.transaction([{ sql: 'INSERT INTO career_desk (id, json) VALUES (1, ?)', params: ['{"football":7}'] }]);
  p.files.set(name, await driver.exportBytes!());
  await driver.close();
  return { hash: stateHash(world), chainHead: head };
}

describe('save migrations on load (P5.5.1)', () => {
  it('a phase 0 career opens upgraded, with its world, proof and desk, and a backup of the original', async () => {
    const p = new MemoryPlatform();
    const before = await phase0Save(p, 'old', [1, 7, 30]);
    const original = p.files.get('old')!.slice();

    const svc = await WorldService.load(p, 'old');
    expect(svc.migration).toEqual({ from: 1, to: saveCore.SAVE_CORE_FORMAT_VERSION, steps: ['m0001-phase0-to-save-core', 'm0002-pack-play-rows'], backupName: migrationBackupName('old', 1) });
    expect(svc.worldSummary().data.stateHash).toBe(before.hash);
    expect(svc.saveHeader().saveFormatVersion).toBe(saveCore.SAVE_CORE_FORMAT_VERSION);
    expect(svc.careerRecipeJson()).toBe('{"rerun":0}');
    expect(svc.saveHeader().summary).toBe('Pat Doe, Harbor State, 2026');
    expect(await svc.loadDesk()).toBe('{"football":7}');
    expect((await svc.verify()).ok).toBe(true);
    // The backup is the original file, byte for byte; no scratch copy is left behind.
    expect(p.files.get(migrationBackupName('old', 1))).toEqual(original);
    expect([...p.files.keys()].sort()).toEqual([migrationBackupName('old', 1), 'old'].sort());

    // The migration row names the format 1 chain head it continues from.
    const SQL = await initSqlJs();
    const meta = new SQL.Database(p.files.get('old')).exec("SELECT value FROM save_meta WHERE key = 'legacy_format1'");
    expect(JSON.parse(String(meta[0]!.values[0]![0])).chainHead).toBe(before.chainHead);

    // The career goes on in the new format and reloads without migrating again.
    expect((await svc.run('AdvanceDay', { days: 7 })).ok).toBe(true);
    const after = svc.worldSummary().data.stateHash;
    await svc.close();
    const again = await WorldService.load(p, 'old');
    expect(again.migration).toBeNull();
    expect(again.worldSummary().data.stateHash).toBe(after);
    expect((await again.verify()).ok).toBe(true);
    await again.close();
  });

  it('the backup copy itself still opens (it upgrades as any old save does)', async () => {
    const p = new MemoryPlatform();
    const before = await phase0Save(p, 'old', [3]);
    await (await WorldService.load(p, 'old')).close();
    const b = await WorldService.load(p, migrationBackupName('old', 1));
    expect(b.worldSummary().data.stateHash).toBe(before.hash);
    await b.close();
  });

  it('a migration that fails leaves the file exactly as it was and says why', async () => {
    const p = new MemoryPlatform();
    await phase0Save(p, 'bad', [1, 7]);
    // Damage the format 1 proof: the chain row no longer matches its contents.
    const SQL = await initSqlJs();
    const db = new SQL.Database(p.files.get('bad'));
    db.run("UPDATE hash_chain SET head = 'ffffffffffffffff' WHERE n = 2");
    p.files.set('bad', db.export());
    const damaged = p.files.get('bad')!.slice();
    const err = await WorldService.load(p, 'bad').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SaveLoadError);
    expect(String((err as Error).message)).toMatch(/could not be updated.*m0001-phase0-to-save-core.*not changed/);
    expect(p.files.get('bad')).toEqual(damaged);
    expect([...p.files.keys()]).toEqual(['bad']);
  });

  it('the runner reads every format this build knows', () => {
    expect(migrations.MIGRATION_STEPS.map((s) => `${s.from}->${s.to}`)).toEqual(['1->2', '2->3']);
  });
});
