// The seat's film room in the career save (P5.4.1, CR-G63-1): table `career_film`, every part compressed through
// the store's blob codec (deflate-raw where the platform has it, P5.3.1). Part `work` is the room's film work
// (grades, responsibility lines, corrections, cut-ups, notes), rewritten on each save; each game's film goes once,
// as `game:<id>:rows` (its film records, paths cut out) and `game:<id>:paths` (the trajectory bytes back to back),
// and is deleted when the room prunes the game out of the user-film window. A path is about 11 KB raw (P2.2.2);
// stored outright so the user's own film survives an engine update (P5.4.1 table).
import { snapshot, type SqlDriver } from '@gm/store';
import { SeatFilmRoom, type FilmGameSave, type FilmWorkSave } from '../week-loop/film-room.ts';

export const FILM_TABLE = 'career_film';
const DDL = `CREATE TABLE IF NOT EXISTS ${FILM_TABLE} (part TEXT PRIMARY KEY, codec TEXT NOT NULL, raw_len INTEGER NOT NULL, blob BLOB NOT NULL);`;

async function hasTable(driver: SqlDriver): Promise<boolean> {
  return (await driver.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [FILM_TABLE])).length > 0;
}

/** Bytes stored per part, for the storage screen and the size check. */
export async function filmBytes(driver: SqlDriver): Promise<number> {
  if (!(await hasTable(driver))) return 0;
  const rows = await driver.all<{ n: number }>(`SELECT SUM(LENGTH(blob)) AS n FROM ${FILM_TABLE}`);
  return Number(rows[0]?.n ?? 0);
}

/**
 * Writes the room: the work part, the games not stored yet, and drops the games the room no longer holds.
 * Returns the parts written.
 */
export async function writeFilm(driver: SqlDriver, f: SeatFilmRoom, codec: snapshot.BlobCodec = snapshot.defaultCodec()): Promise<number> {
  await driver.exec(DDL);
  const have = new Set((await driver.all<{ part: string }>(`SELECT part FROM ${FILM_TABLE}`)).map((r) => r.part));
  const kept = new Set(f.savedGames().map((g) => `game:${g}`));
  const enc = async (part: string, raw: Uint8Array) => ({ sql: `INSERT OR REPLACE INTO ${FILM_TABLE} (part, codec, raw_len, blob) VALUES (?, ?, ?, ?)`, params: [part, codec.id, raw.length, await codec.encode(raw)] });
  const stmts: { sql: string; params?: unknown[] }[] = [];
  for (const part of have) {
    const g = part.startsWith('game:') ? part.slice(0, part.lastIndexOf(':')) : null;
    // A game the room pruned (or a room for another seat team, after a new job) leaves the table.
    if (g !== null && !kept.has(g)) stmts.push({ sql: `DELETE FROM ${FILM_TABLE} WHERE part = ?`, params: [part] });
  }
  for (const gameId of f.savedGames()) {
    if (have.has(`game:${gameId}:rows`) && have.has(`game:${gameId}:paths`)) continue;
    const g = f.saveGame(gameId)!;
    const { paths, ...rows } = g;
    stmts.push(await enc(`game:${gameId}:rows`, snapshot.utf8(JSON.stringify(rows))));
    stmts.push(await enc(`game:${gameId}:paths`, paths));
  }
  stmts.push(await enc('work', snapshot.utf8(JSON.stringify(f.saveWork()))));
  await driver.transaction(stmts as Parameters<SqlDriver['transaction']>[0]);
  return stmts.length;
}

/** The room a save holds, or null when it has none (a save from before film was kept). */
export async function readFilm(driver: SqlDriver): Promise<SeatFilmRoom | null> {
  if (!(await hasTable(driver))) return null;
  const parts = new Map<string, Uint8Array>();
  for (const b of await driver.all<{ part: string; codec: string; raw_len: number; blob: Uint8Array }>(`SELECT part, codec, raw_len, blob FROM ${FILM_TABLE}`)) {
    const raw = await snapshot.codecById(b.codec).decode(b.blob);
    if (raw.length !== Number(b.raw_len)) throw new Error(`film save: part ${b.part} decodes to ${raw.length} bytes, the save says ${b.raw_len}`);
    parts.set(b.part, raw);
  }
  const work = parts.get('work');
  if (!work) return null;
  const w = JSON.parse(snapshot.fromUtf8(work)) as FilmWorkSave;
  const games: FilmGameSave[] = [];
  for (const g of w.games) {
    const rows = parts.get(`game:${g.gameId}:rows`), paths = parts.get(`game:${g.gameId}:paths`);
    if (!rows || !paths) continue;
    games.push({ ...(JSON.parse(snapshot.fromUtf8(rows)) as Omit<FilmGameSave, 'paths'>), paths });
  }
  return SeatFilmRoom.restore({ work: w, games });
}
