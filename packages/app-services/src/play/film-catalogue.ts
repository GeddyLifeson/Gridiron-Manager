// The save's league film catalogue (N1, Marlon 2026-11-30: "film of every game that is played, like a catalogue,
// specific to that save", including every game of the history the user chose to simulate; not the baked master
// history). Every world game of the save is kept, and its film is rebuilt on demand.
//
// Why replay and not stored film. Real tick film measures 36.7 KB a play raw and 1.3 MB a game stored (PR 548): a
// small world plays about 1,100 games a season, so stored film would be about 1.4 GB a season. Play records without
// the paths are still 172 KB a game deflated (about 190 MB a season). But a game is a pure function of its input
// (J13: same input, same seed, same engine, same game), so the catalogue keeps each game's input and replays it
// into film when the user opens it (about 2 s a game on the tick engine). Measured 2026-11-30, small world, the
// 2026 season: the two clubs' game-day teams are 29.6 KB a game deflated one by one; pooled over a season (each
// distinct player stored once, his game-day state per game) 5.4 KB a game, so about 6 MB a season. A history game
// on placeholder rosters keeps no teams at all (about 0.1 KB).
//
// Limits. A replay is exact only on the engine that played the game: an entry keeps the engine version, and an
// entry from another engine shows its score but cannot be replayed (`replayable`). The seat's own games depend on
// the user's chart, calls and staff, so they keep their play records instead (`records`), and the full film of the
// recent ones stays in the seat's film room (film-save.ts).
//
// Storage. Each save has its own shelf (platform `filmShelf`, beside the save file, never inside the career save's
// database, which the browser writes whole on every flush). A week's games go in part `<season>.w<week>`; when a
// season ends its weeks are merged into part `<season>.season` with one player pool, and the week parts removed.
import { ENGINE_VERSION, flow } from '@gm/engine-game';
import { snapshot } from '@gm/store';
import type { GameDeps, GameInput, PlayRecord, SimTeam } from '@gm/schema';
import { season as seasons } from '@gm/world';
import type { SqlDriver } from '@gm/store';
import { liveTap } from '../presentation/live/index.ts';
import type { FilmShelf } from '../platform.ts';

/** One game of the catalogue. */
export interface CatalogueGame {
  readonly gameId: number;
  readonly seasonYear: number;
  readonly week: number;
  readonly ruleSetId: string;
  readonly resolverId: seasons.RealResolver;
  /** The engine that played it (ENGINE_VERSION plus the resolver's version); a replay needs the same. */
  readonly engine: string;
  readonly seedHex: string;
  /** World team ids, home first. */
  readonly teamIds: readonly [number, number];
  readonly score: readonly [number, number];
  readonly surfaceType?: string;
  /** The clubs' own game-day teams; absent: the real game's placeholder rosters (a history run). */
  readonly teams?: readonly [SimTeam, SimTeam];
  /** The seat's games: the play records as played (no replay: the input depends on the user's calls). */
  readonly records?: readonly PlayRecord[];
}

/** The catalogue's list row: everything but the teams and records. */
export type CatalogueRow = Omit<CatalogueGame, 'teams' | 'records'> & { readonly kind: 'replay' | 'records' };

/** Where a save's catalogue parts live (platform.ts `FilmShelf`, scoped to one save). */
export interface FilmShelfPart {
  put(part: string, bytes: Uint8Array): Promise<void>;
  get(part: string): Promise<Uint8Array | null>;
  parts(): Promise<string[]>;
  remove(part: string): Promise<void>;
}

const VERSION = 1;

const engines = new Map<string, string>();
/**
 * The engine string a catalogue entry carries for a resolver: the game engine and the resolver's own version. A
 * parameter change that keeps both would still play a different game; the replay's score check catches that.
 */
export function engineOf(resolverId: seasons.RealResolver): string {
  let e = engines.get(resolverId);
  if (e === undefined) {
    const core = seasons.createRealGameCore('pro_2026', { resolver: resolverId });
    const r = core.deps(core.input(0, '0000000000000000')).resolver;
    e = `${ENGINE_VERSION} / ${r.id} ${r.version}`;
    engines.set(resolverId, e);
  }
  return e;
}

// ---- Encoding: one player pool per part ----

type PlayerRef = readonly [number, SimTeam['players'][number]['gameDay']];
interface StoredTeam { readonly rest: Omit<SimTeam, 'players'>; readonly players: readonly PlayerRef[] }
interface StoredGame extends Omit<CatalogueGame, 'teams'> { readonly teams?: readonly [StoredTeam, StoredTeam] }
interface StoredPart { readonly v: number; readonly pool: readonly string[]; readonly games: readonly StoredGame[] }

/** A part's bytes before compression: the games with every distinct player (game-day state aside) stored once. */
export function encodePart(games: readonly CatalogueGame[]): Uint8Array {
  const pool: string[] = [];
  const index = new Map<string, number>();
  const team = (t: SimTeam): StoredTeam => {
    const { players, ...rest } = t;
    return {
      rest, players: players.map((p): PlayerRef => {
        const { gameDay, ...still } = p;
        const key = JSON.stringify(still);
        let i = index.get(key);
        if (i === undefined) { i = pool.length; pool.push(key); index.set(key, i); }
        return [i, gameDay];
      }),
    };
  };
  const stored: StoredGame[] = games.map((g) => {
    const { teams, ...rest } = g;
    return teams ? { ...rest, teams: [team(teams[0]), team(teams[1])] } : rest;
  });
  return snapshot.utf8(JSON.stringify({ v: VERSION, pool, games: stored } satisfies StoredPart));
}

export function decodePart(raw: Uint8Array): CatalogueGame[] {
  const part = JSON.parse(snapshot.fromUtf8(raw)) as StoredPart;
  if (part.v !== VERSION) throw new Error(`film catalogue: part version ${part.v}, this build reads ${VERSION}`);
  const pool = part.pool.map((s) => JSON.parse(s) as Omit<SimTeam['players'][number], 'gameDay'>);
  const team = (t: StoredTeam): SimTeam => ({ ...t.rest, players: t.players.map(([i, gameDay]) => ({ ...pool[i]!, gameDay })) }) as SimTeam;
  return part.games.map((g) => {
    const { teams, ...rest } = g;
    return teams ? { ...rest, teams: [team(teams[0]), team(teams[1])] as const } : rest;
  });
}

// ---- Parts on the shelf: a stored part is the codec id, a colon, then the compressed bytes ----

async function writePart(shelf: FilmShelfPart, part: string, games: readonly CatalogueGame[], codec: snapshot.BlobCodec): Promise<void> {
  const head = snapshot.utf8(`${codec.id}:`);
  const body = await codec.encode(encodePart(games));
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0); out.set(body, head.length);
  await shelf.put(part, out);
}

async function readPart(shelf: FilmShelfPart, part: string): Promise<CatalogueGame[]> {
  const b = await shelf.get(part);
  if (!b) return [];
  const colon = b.indexOf(0x3a);
  if (colon < 0) throw new Error(`film catalogue: part ${part} has no codec mark`);
  const raw = await snapshot.codecById(snapshot.fromUtf8(b.subarray(0, colon))).decode(b.subarray(colon + 1));
  return decodePart(raw);
}

const weekPart = (season: number, week: number) => `${season}.w${String(week).padStart(2, '0')}`;
const seasonPart = (season: number) => `${season}.season`;
const seasonOfPart = (part: string) => Number(part.slice(0, part.indexOf('.')));

/** A save's league film catalogue on its shelf. */
export class FilmCatalogue {
  private pending: CatalogueGame[] = [];
  constructor(private readonly shelf: FilmShelfPart, private readonly codec: snapshot.BlobCodec = snapshot.defaultCodec()) {}

  /** Games waiting to be written. */
  get waiting(): number { return this.pending.length; }

  add(games: readonly CatalogueGame[]): void { this.pending.push(...games); }

  /**
   * Writes the waiting games, one part per season and week (a part already on the shelf takes the new games
   * beside its own; a game filed twice keeps its last entry). Returns the games written.
   */
  async flush(): Promise<number> {
    const games = this.pending;
    this.pending = [];
    const byPart = new Map<string, CatalogueGame[]>();
    for (const g of games) { const k = weekPart(g.seasonYear, g.week); byPart.set(k, [...(byPart.get(k) ?? []), g]); }
    for (const [part, add] of byPart) {
      const have = await readPart(this.shelf, part);
      await writePart(this.shelf, part, merge(have, add), this.codec);
    }
    return games.length;
  }

  /** Merges a finished season's week parts into one part with one player pool, and removes the week parts. */
  async closeSeason(season: number): Promise<void> {
    await this.flush();
    const weeks = (await this.shelf.parts()).filter((p) => p.startsWith(`${season}.w`)).sort();
    if (weeks.length === 0) return;
    let all = await readPart(this.shelf, seasonPart(season));
    for (const w of weeks) all = merge(all, await readPart(this.shelf, w));
    await writePart(this.shelf, seasonPart(season), all, this.codec);
    for (const w of weeks) await this.shelf.remove(w);
  }

  /** Seasons on the shelf, oldest first. */
  async seasons(): Promise<number[]> {
    return [...new Set((await this.shelf.parts()).map(seasonOfPart))].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  }

  /** Every game of a season (the waiting ones too), by week then game id. */
  async season(season: number): Promise<CatalogueGame[]> {
    const parts = (await this.shelf.parts()).filter((p) => seasonOfPart(p) === season).sort();
    let all: CatalogueGame[] = [];
    for (const p of parts) all = merge(all, await readPart(this.shelf, p));
    all = merge(all, this.pending.filter((g) => g.seasonYear === season));
    return all.sort((a, b) => a.week - b.week || a.gameId - b.gameId);
  }

  /** The list rows of a season (no teams or records). */
  async rows(season: number): Promise<CatalogueRow[]> {
    return (await this.season(season)).map(({ teams: _t, records, ...row }) => ({ ...row, kind: records ? 'records' : 'replay' }));
  }

  async game(season: number, gameId: number): Promise<CatalogueGame | null> {
    return (await this.season(season)).find((g) => g.gameId === gameId) ?? null;
  }

  /** Bytes the catalogue holds on the shelf. */
  async bytes(): Promise<number> {
    let n = 0;
    for (const p of await this.shelf.parts()) n += (await this.shelf.get(p))?.length ?? 0;
    return n;
  }
}

function merge(have: readonly CatalogueGame[], add: readonly CatalogueGame[]): CatalogueGame[] {
  const key = (g: CatalogueGame) => `${g.seasonYear}:${g.gameId}`;
  const out = new Map(have.map((g) => [key(g), g]));
  for (const g of add) out.set(key(g), g);
  return [...out.values()];
}

// ---- Replay ----

/** Whether this build can rebuild the game's film (same engine; or the seat's records are kept). */
export function replayable(g: CatalogueGame): boolean { return g.records !== undefined || g.engine === engineOf(g.resolverId); }

/** A replayed game: what the film room files (week-loop film-room `file`). */
export interface ReplayedGame {
  readonly records: readonly PlayRecord[];
  readonly input: GameInput;
  readonly geometry: GameDeps['geometry'];
  readonly params: GameDeps['params'];
  readonly score: readonly [number, number];
  /** The play's drawn path (null for the seat's record-only games). */
  trajectory(playNumber: number): ReturnType<ReturnType<typeof liveTap>['trajectory']>;
}

/**
 * Plays a catalogue game again on this engine, with every play's path kept. Throws when the engine differs or the
 * replay does not end on the stored score (the catalogue never shows a different game as this one).
 */
export function replayGame(g: CatalogueGame): ReplayedGame {
  if (g.engine !== engineOf(g.resolverId)) throw new Error(`film catalogue: game ${g.gameId} of ${g.seasonYear} was played on "${g.engine}", this build is "${engineOf(g.resolverId)}"`);
  const core = seasons.createRealGameCore(g.ruleSetId, { resolver: g.resolverId });
  const input = seasons.historyGameInput(core, g.gameId, g.seedHex, g.teams ? { teams: g.teams, ...(g.surfaceType ? { surfaceType: g.surfaceType } : {}) } : undefined);
  const deps = core.deps(input);
  const tap = liveTap(deps.resolver);
  const result = flow.simulateGame(input, { ...deps, resolver: tap.resolver });
  const score = [result.final.score[0], result.final.score[1]] as const;
  if (score[0] !== g.score[0] || score[1] !== g.score[1]) throw new Error(`film catalogue: game ${g.gameId} of ${g.seasonYear} replays ${score[0]}-${score[1]}, the record says ${g.score[0]}-${g.score[1]}`);
  return { records: result.records, input, geometry: deps.geometry, params: core.params, score, trajectory: (n) => tap.trajectory(n) };
}

/** A world game as the games step played it, for the catalogue. */
export function catalogueEntry(req: { readonly game: { readonly gameId: number; readonly homeTeamId: number; readonly awayTeamId: number }; readonly seasonYear: number; readonly week: number; readonly seedHex: string; readonly ruleSetId: string },
  played: { readonly homePoints: number; readonly awayPoints: number }, resolverId: seasons.RealResolver, teams?: readonly [SimTeam, SimTeam] | null, surfaceType?: string | null): CatalogueGame {
  return {
    gameId: req.game.gameId, seasonYear: req.seasonYear, week: req.week, ruleSetId: req.ruleSetId, resolverId, engine: engineOf(resolverId), seedHex: req.seedHex,
    teamIds: [req.game.homeTeamId, req.game.awayTeamId], score: [played.homePoints, played.awayPoints],
    ...(teams ? { teams } : {}), ...(surfaceType ? { surfaceType } : {}),
  };
}

// ---- Shelves ----

/** A shelf in memory (tests, headless runs). */
export function memoryShelf(): FilmShelfPart {
  const m = new Map<string, Uint8Array>();
  return {
    put: async (p, b) => { m.set(p, b); }, get: async (p) => m.get(p) ?? null,
    parts: async () => [...m.keys()].sort(), remove: async (p) => { m.delete(p); },
  };
}

const SHELF_TABLE = 'film_catalogue';
/**
 * A shelf in the save's own database, for a platform that writes SQLite in place (the desktop shell's native file),
 * where a large table costs nothing at each commit.
 */
export function sqlShelf(driver: SqlDriver): FilmShelfPart {
  const ddl = () => driver.exec(`CREATE TABLE IF NOT EXISTS ${SHELF_TABLE} (part TEXT PRIMARY KEY, blob BLOB NOT NULL);`);
  return {
    put: async (p, b) => { await ddl(); await driver.transaction([{ sql: `INSERT OR REPLACE INTO ${SHELF_TABLE} (part, blob) VALUES (?, ?)`, params: [p, b] }]); },
    get: async (p) => { await ddl(); return (await driver.all<{ blob: Uint8Array }>(`SELECT blob FROM ${SHELF_TABLE} WHERE part = ?`, [p]))[0]?.blob ?? null; },
    parts: async () => { await ddl(); return (await driver.all<{ part: string }>(`SELECT part FROM ${SHELF_TABLE} ORDER BY part`)).map((r) => r.part); },
    remove: async (p) => { await ddl(); await driver.transaction([{ sql: `DELETE FROM ${SHELF_TABLE} WHERE part = ?`, params: [p] }]); },
  };
}

/** Whether the save's database holds a catalogue table (the desktop's shelf, or a career file that carries one). */
export async function hasShelfTable(driver: SqlDriver): Promise<boolean> {
  return (await driver.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [SHELF_TABLE])).length > 0;
}

/** Drops the catalogue table from a save's database (after its parts moved to the platform's shelf). */
export async function dropShelfTable(driver: SqlDriver): Promise<void> {
  await driver.exec(`DROP TABLE IF EXISTS ${SHELF_TABLE};`);
}

/** Copies every part of one shelf onto another, part by part (a career file's export and import). Returns the parts copied. */
export async function copyShelf(from: FilmShelfPart, to: FilmShelfPart): Promise<number> {
  const parts = await from.parts();
  for (const p of parts) {
    const b = await from.get(p);
    if (b) await to.put(p, b);
  }
  return parts.length;
}

/** One save's part of a platform shelf. */
export function shelfFor(shelf: FilmShelf, save: string): FilmShelfPart {
  return { put: (p, b) => shelf.put(save, p, b), get: (p) => shelf.get(save, p), parts: () => shelf.parts(save), remove: (p) => shelf.remove(save, p) };
}
