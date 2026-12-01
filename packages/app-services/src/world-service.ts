// Command handling, read models and saves (P1.1.3, P1.3.1, P1.3.2). Phase 0 runs on the main thread
// behind async calls with the same shapes a world worker will use (P2.1.2 moves it in phase 2).
import {
  stateHash, chainNext, canonicalBytes, bytesHash, CHAIN_GENESIS, ENGINE_CORE_VERSION,
} from '@gm/engine-core';
import { applyCommand, emptyWorld, isCheckpoint } from '@gm/league';
import { RULE_SET_FILES, LEAGUE_RULES_IDS } from '@gm/rules-data';
import { DUMMY_PARAMETER_SET, ENGINE_VERSION } from '@gm/engine-game';
import { type SaveHeader, type WorldState, type WorldSummaryModel, WorldSummaryModel as WorldSummarySchema } from '@gm/schema';
import {
  save as saveCore, migrations, retention, type SqlDriver, type ContentItem, type ReplayDeps,
} from '@gm/store';
import type { Platform } from './platform.ts';
import type { CareerYear, CareerYearOptions } from './play/career-year.ts';
import { readCareerYear, readLiveWorldMeta, writeCareerYear, type LiveWorldMeta, type WriteCareerYearOptions, type ReadCareerYearCheck } from './play/career-save.ts';
import { readFilm, writeFilm } from './play/film-save.ts';
import { FilmCatalogue, copyShelf, dropShelfTable, hasShelfTable, shelfFor, sqlShelf, type CatalogueGame } from './play/film-catalogue.ts';
import type { SeatFilmRoom } from './week-loop/film-room.ts';
import { competitionLabel } from './newgame/event-lines.ts';

export const APP_SERVICES_VERSION = `app 0.0.1 / ${ENGINE_VERSION}`;

export interface NewCareerOptions {
  saveName: string;
  masterSeedHex: string;
  startSeasonYear: number;
  /**
   * A career from the new-game flow: the recipe that rebuilds its start (JSON of newgame.CareerRecipe),
   * the user's person, job and a summary line for the load list. Absent makes the phase 0 empty world.
   */
  career?: { readonly recipeJson: string; readonly userPersonId: number; readonly userJob: string; readonly summary: string };
}

/** The header key holding a career save's rebuild recipe. */
export const CAREER_RECIPE_KEY = 'careerRecipe';

export type CommandOutcome = { ok: true; events: { type: string; detail: string }[] } | { ok: false; reason: string; code: string };

/** What a load did to the file (P5.5.1): nothing, or an upgrade from an older save format with a backup kept. */
export type LoadMigration = null | { readonly from: number; readonly to: number; readonly steps: readonly string[]; readonly backupName: string | null };

/** A save the load refused before opening it: a newer build's format, or a migration that failed (the file is left as it was). */
export class SaveLoadError extends Error {
  constructor(message: string, readonly outcome: unknown) { super(message); this.name = 'SaveLoadError'; }
}

/** Name of the copy of an older save kept beside it before it is upgraded (P5.5.1). */
export function migrationBackupName(saveName: string, fromFormat: number): string {
  return `${saveName} (backup, format ${fromFormat})`;
}

function contentItems(): ContentItem[] {
  return RULE_SET_FILES.map((f) => ({ id: `ruleset:${f.ruleset_id}`, kind: 'ruleset', hash: bytesHash(canonicalBytes(f)), body: f }));
}

const SAVE_VERSIONS = { engineVersion: ENGINE_VERSION, parameterSetVersion: DUMMY_PARAMETER_SET };

function recipeOf(header: SaveHeader): string | null {
  const v = header.generatorOptions[CAREER_RECIPE_KEY];
  return typeof v === 'string' ? v : null;
}

/**
 * The core functions the save core needs (P1.1.3, P5.2.1). The hashes are the ones the phase 0 save
 * used, so format 1 saves migrate with their hash chain checked and every later hash unchanged.
 */
export function saveDeps(): saveCore.SaveCoreDeps<WorldState> {
  return {
    apply: (w, cmd) => {
      const r = applyCommand(w, cmd);
      return r.ok ? { ok: true, state: r.world, events: r.events } : { ok: false, reason: r.reason, code: r.code };
    },
    describe: (w, header) => ({
      calendar: w.calendar,
      ruleSets: w.competitions.map((c) => ({ competitionId: c.id, ruleSetId: c.ruleSetId, leagueRulesId: c.leagueRulesId })),
      summary: recipeOf(header) !== null ? header.summary : `${w.competitions.length} competitions, season ${w.calendar.seasonYear}, day ${w.calendar.dayIndex}`,
    }),
    stateHash,
    bytesHash,
    eventsHash: (e) => bytesHash(canonicalBytes(e)),
    chainNext,
    genesis: CHAIN_GENESIS,
  };
}

/** The save core's replay report, with the replayed state hash and the chain head under their phase 0 names. */
export type SaveCheckReport = saveCore.ReplayReport & { readonly replayedHash: string; readonly chainHead: string };

export class WorldService {
  private version = 0;
  private constructor(
    private readonly platform: Platform,
    readonly saveName: string,
    private readonly save: saveCore.SaveFile<WorldState>,
    private readonly driver: SqlDriver,
    /** What the load did to the file: null for a current save or a new career. */
    readonly migration: LoadMigration = null,
  ) {}

  private static saveOptions(platform: Platform, saveName: string, driver: SqlDriver): saveCore.SaveOptions {
    return {
      appVersion: `${platform.appVersion()} / ${APP_SERVICES_VERSION}`,
      persist: () => platform.flushSave(saveName, driver),
      // Every table stays plain: the world state holds no play rows (they live in the career tables).
      packedTables: [],
    };
  }

  static async newCareer(platform: Platform, o: NewCareerOptions): Promise<WorldService> {
    const driver = await platform.openSave(o.saveName, true);
    const appVersion = `${platform.appVersion()} / ${APP_SERVICES_VERSION}`;
    const header: saveCore.NewSaveHeader = {
      engineVersion: ENGINE_VERSION,
      parameterSetVersion: DUMMY_PARAMETER_SET,
      masterSeed: o.masterSeedHex,
      generatorOptions: { worldSize: 'small', ...(o.career ? { [CAREER_RECIPE_KEY]: o.career.recipeJson } : {}) },
      contentManifest: contentItems().map((c) => ({ packId: c.id, version: '2026', hash: c.hash })),
      ruleSets: [],
      settings: { worldSize: 'small', retentionProfile: 'standard' },
      certified: true,
      calendar: { seasonYear: o.startSeasonYear, dayIndex: 0 },
      userPersonId: o.career?.userPersonId ?? null,
      userJob: o.career?.userJob ?? null,
      summary: o.career?.summary ?? 'Empty world',
      createdWith: appVersion,
      lastWrittenWith: appVersion,
    };
    const file = await saveCore.SaveFile.create(driver, saveDeps(), { header, state: emptyWorld(), versions: SAVE_VERSIONS, content: contentItems() }, WorldService.saveOptions(platform, o.saveName, driver));
    const svc = new WorldService(platform, o.saveName, file, driver);
    const r = await svc.run('CreateWorld', {
      masterSeedHex: o.masterSeedHex,
      startSeasonYear: o.startSeasonYear,
      competitions: [
        { name: 'College', level: 'college', ruleSetId: 'college_2026', leagueRulesId: LEAGUE_RULES_IDS[1] },
        { name: 'Pro', level: 'pro', ruleSetId: 'pro_2026', leagueRulesId: LEAGUE_RULES_IDS[0] },
      ],
    });
    if (!r.ok) throw new Error(`world creation failed: ${r.reason}`);
    return svc;
  }

  /**
   * Opens a save (P5.1, P5.8.1). A save in an older format is upgraded first (P5.5.1): the migration
   * runs on a copy, the original bytes are kept beside the save as a backup, and only then is the save
   * replaced with the upgraded copy. A failed migration leaves the file as it was and throws.
   */
  static async load(platform: Platform, saveName: string): Promise<WorldService> {
    let driver = await platform.openSave(saveName, false);
    const deps = saveDeps();
    let opts = WorldService.saveOptions(platform, saveName, driver);
    const scratchName = `${saveName} (updating)`;
    const outcome = await migrations.openOrMigrate(driver, {
      deps, versions: SAVE_VERSIONS, appVersion: opts.appVersion, saveOptions: opts,
      // The copy is a save of its own on the platform, so every platform migrates with its own driver.
      openScratch: async (bytes) => {
        await platform.importSave(scratchName, bytes);
        return platform.openSave(scratchName, false);
      },
    });
    const dropScratch = async (): Promise<void> => {
      if ((await platform.listSaves()).some((s) => s.name === scratchName)) await platform.deleteSave(scratchName);
    };
    if (outcome.status === 'not_loaded') {
      await driver.close();
      await dropScratch();
      const o = outcome.outcome;
      const why = o.status === 'newer' ? `made with a newer version (save format ${o.format}, this build reads ${saveCore.SAVE_CORE_FORMAT_VERSION})`
        : o.status === 'failed' ? `could not be updated to the current format (step ${o.step ?? 'none'}): ${o.reason}. The file was not changed.`
          : `cannot be read: ${o.reason}`;
      throw new SaveLoadError(`save ${saveName} ${why}`, o);
    }
    let file = outcome.save;
    let migration: LoadMigration = null;
    if (outcome.migrated) {
      const m = outcome.migrated;
      const backupName = migrationBackupName(saveName, m.from);
      const existing = new Set((await platform.listSaves()).map((s) => s.name));
      await platform.importSave(backupName, m.backup);
      const bytes = await m.migrated.exportBytes!();
      await file.close();
      await driver.close();
      await platform.importSave(saveName, bytes);
      await dropScratch();
      driver = await platform.openSave(saveName, false);
      opts = WorldService.saveOptions(platform, saveName, driver);
      file = await saveCore.SaveFile.open(driver, deps, opts);
      if (file.header().hashChainHead !== m.chainHead || stateHash(file.state()) !== m.stateHash) {
        throw new SaveLoadError(`save ${saveName} did not read back as it was upgraded; the backup ${backupName} holds the original`, m);
      }
      migration = { from: m.from, to: m.to, steps: m.steps, backupName: existing.has(backupName) ? null : backupName };
    }
    const svc = new WorldService(platform, saveName, file, driver, migration);
    const v = await svc.verify();
    if (!v.ok) throw new Error(`save failed its integrity check: ${v.problems.join('; ')}`);
    return svc;
  }

  /** Issues one command (P1.1.3): validate and apply in the core, then log and save in one transaction. */
  async run(type: string, payload: unknown): Promise<CommandOutcome> {
    const checkpoint = isCheckpoint(type) ? { ...SAVE_VERSIONS, kind: type === 'CreateWorld' ? 'other' as const : 'week' as const } : undefined;
    const r = await this.save.issue(
      { type, actor: { personId: null, job: 'system' }, worldTime: this.save.state().calendar, payload, schemaVersion: 1 },
      { advancesTime: type === 'AdvanceDay', ...(checkpoint ? { checkpoint } : {}) },
    );
    if (!r.ok) return { ok: false, reason: r.reason, code: r.code }; // rejected commands are not logged
    this.version += 1;
    return { ok: true, events: r.events as { type: string; detail: string }[] };
  }

  /** P1.1.3 acceptance 2 and P5.3.2: replay the log from the creation snapshot and check every hash. */
  async verify(): Promise<SaveCheckReport> {
    const first = (await this.save.snapshots())[0];
    const r = await this.save.verifyByReplay(first?.id);
    return { ...r, replayedHash: r.stateHash, chainHead: this.save.chainHead() };
  }

  worldSummary(): WorldSummaryModel {
    const w = this.save.state();
    return WorldSummarySchema.parse({
      key: 'worldSummary',
      version: this.version,
      permission: 'Read',
      data: {
        masterSeedHex: w.masterSeedHex,
        calendar: w.calendar,
        competitions: w.competitions.map((c) => ({ id: c.id, name: competitionLabel(c.name), level: c.level, ruleSetId: c.ruleSetId, teamCount: c.teamIds.length })),
        peopleCount: w.people.length,
        stateHash: stateHash(w),
      },
      meta: {},
    });
  }

  saveHeader(): SaveHeader { return this.save.header(); }

  /**
   * The career's season in progress (JSON of play.SeasonPlaySave: the season state and the seat's game
   * outcomes), written over the last one and flushed. Its own table; the world state and command log are unchanged.
   */
  async saveSeason(json: string): Promise<void> { await this.saveCareerJson('career_season', json); }

  /** The season saved by `saveSeason`, or null when the career has not moved yet. */
  async loadSeason(): Promise<string | null> { return this.loadCareerJson('career_season'); }

  /** Writes the coach's football desk (playbook, plans, call sheets, drawn plays; JSON) into this save and flushes it. */
  async saveDesk(json: string): Promise<void> { await this.saveCareerJson('career_desk', json); }

  /** The desk saved by `saveDesk`, or null when the coach has not changed it yet. */
  async loadDesk(): Promise<string | null> { return this.loadCareerJson('career_desk'); }

  private async saveCareerJson(table: 'career_season' | 'career_desk', json: string): Promise<void> {
    await this.driver.exec(`CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY, json TEXT NOT NULL)`);
    await this.driver.transaction([{ sql: `INSERT OR REPLACE INTO ${table} (id, json) VALUES (1, ?)`, params: [json] }]);
    await this.platform.flushSave(this.saveName, this.driver);
  }

  private async loadCareerJson(table: 'career_season' | 'career_desk'): Promise<string | null> {
    const t = await this.driver.all<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);
    if (!t[0] || Number(t[0].n) === 0) return null;
    const rows = await this.driver.all<{ json: string }>(`SELECT json FROM ${table} WHERE id = 1`);
    return rows[0]?.json ?? null;
  }

  /** The user's person id in a career save (the coach the new-game flow created); null for a phase 0 world. */
  careerUserPersonId(): number | null { return this.save.header().userPersonId ?? null; }

  /** The career recipe (JSON) of a save made by the new-game flow; null for a phase 0 world. */
  careerRecipeJson(): string | null { return recipeOf(this.save.header()); }

  /** Writes the career's live world (the career year) into this save and flushes the file (P5, X12.1). */
  async saveCareerYear(y: CareerYear, o?: WriteCareerYearOptions): Promise<LiveWorldMeta> {
    const meta = await writeCareerYear(this.driver, y, undefined, o);
    await this.platform.flushSave(this.saveName, this.driver);
    return meta;
  }

  /** The career year this save holds, checked against its saved world hash, or null when it has none. */
  loadCareerYear(o: Omit<CareerYearOptions, 'world' | 'seatTeamId'>, check?: ReadCareerYearCheck): Promise<CareerYear | null> {
    return readCareerYear(this.driver, o, check);
  }

  /**
   * Writes the seat's film room into this save and flushes it (P5.4.1): first the room drops the games older than
   * the save's user-film window (store.retention.<profile>.userFilm, the current season counting as one).
   */
  async saveFilm(room: SeatFilmRoom, currentSeason: number): Promise<void> {
    room.prune(currentSeason, retention.retentionPolicy(this.save.header().settings.retentionProfile).userFilm);
    await writeFilm(this.driver, room);
    await this.platform.flushSave(this.saveName, this.driver);
  }

  /** The film room this save holds, or null when it has none. */
  loadFilm(): Promise<SeatFilmRoom | null> { return readFilm(this.driver); }

  private catalogue: FilmCatalogue | null = null;
  /**
   * The save's league film catalogue (play/film-catalogue.ts): every world game of this save, kept as its input and
   * replayed into film on demand. On the platform's shelf beside the save file; where the platform has none (the
   * desktop shell writes its native SQLite in place), a table in the save itself.
   */
  filmCatalogue(): FilmCatalogue {
    return (this.catalogue ??= new FilmCatalogue(this.platform.filmShelf ? shelfFor(this.platform.filmShelf, this.saveName) : sqlShelf(this.driver)));
  }

  /** The chosen history's games (new career): one closed part per season. */
  async saveHistoryFilm(games: readonly CatalogueGame[]): Promise<void> {
    const bySeason = new Map<number, CatalogueGame[]>();
    for (const g of games) bySeason.set(g.seasonYear, [...(bySeason.get(g.seasonYear) ?? []), g]);
    for (const [season, list] of [...bySeason].sort((a, b) => a[0] - b[0])) await this.saveCatalogue(list, season);
  }

  /** Files games into the catalogue and writes them to the shelf (a shelf in the save itself is flushed with it). */
  async saveCatalogue(games: readonly CatalogueGame[], closeSeason?: number): Promise<void> {
    const c = this.filmCatalogue();
    c.add(games);
    await c.flush();
    if (closeSeason !== undefined) await c.closeSeason(closeSeason);
    if (!this.platform.filmShelf) await this.platform.flushSave(this.saveName, this.driver);
  }

  /** Where the saved live world stands, without restoring it; null when the save has none. */
  liveWorldMeta(): Promise<LiveWorldMeta | null> { return readLiveWorldMeta(this.driver); }

  async close(): Promise<void> { await this.save.close(); }

  /**
   * The career file to download (O5, P5.7) with the save's league film catalogue inside it. The catalogue lives
   * beside the save (platform.ts FilmShelf), so a plain export would leave every filmed game behind: the parts are
   * copied into the file's own catalogue table on a scratch copy, and the save itself is never changed. A platform
   * without a shelf (desktop) keeps that table in the save already.
   */
  static async exportCareer(platform: Platform, saveName: string): Promise<Uint8Array> {
    const bytes = await platform.exportSave(saveName);
    const shelf = platform.filmShelf;
    if (!shelf || (await shelf.parts(saveName)).length === 0) return bytes;
    const scratch = `${saveName} (export)`;
    const drop = async () => { if ((await platform.listSaves()).some((s) => s.name === scratch)) await platform.deleteSave(scratch); };
    await drop();
    await platform.importSave(scratch, bytes);
    const d = await platform.openSave(scratch, false);
    try {
      await copyShelf(shelfFor(shelf, saveName), sqlShelf(d));
      if (d.exportBytes) return await d.exportBytes();
      await platform.flushSave(scratch, d);
      return await platform.exportSave(scratch);
    } finally {
      await d.close();
      await drop();
    }
  }

  /**
   * Imports a career file as `saveName`. A file that carries a film catalogue table (exportCareer) puts its parts
   * on the platform's shelf and drops the table, so the save the platform rewrites on every flush stays small; a
   * platform without a shelf keeps the table where it is.
   */
  static async importCareer(platform: Platform, saveName: string, bytes: Uint8Array): Promise<void> {
    await platform.importSave(saveName, bytes);
    const shelf = platform.filmShelf;
    if (!shelf) return;
    const d = await platform.openSave(saveName, false);
    try {
      if (!(await hasShelfTable(d))) return;
      await copyShelf(sqlShelf(d), shelfFor(shelf, saveName));
      await dropShelfTable(d);
      await d.exec('VACUUM;');
      await platform.flushSave(saveName, d);
    } finally {
      await d.close();
    }
  }
}

/** The core functions a save replay needs (P1.1.3). */
export function replayDeps(): ReplayDeps {
  return {
    apply: (w, cmd) => applyCommand(w, cmd),
    stateHash,
    eventsHash: (e) => bytesHash(canonicalBytes(e)),
    chainNext,
    genesis: CHAIN_GENESIS,
  };
}

export const VERSIONS = { engineCore: ENGINE_CORE_VERSION, engine: ENGINE_VERSION, parameterSet: DUMMY_PARAMETER_SET, saveFormat: saveCore.SAVE_CORE_FORMAT_VERSION };
