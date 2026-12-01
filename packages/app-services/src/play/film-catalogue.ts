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
// entry from another engine shows its score but cannot be replayed (`replayable`).
//
// The seat's league. The season session plays the seat's own competition (career-year.ts writes its games into the
// world; the world's games step never plays them), so its games are filed from there: every other club's game as
// its fixture, seed, books and game-day teams (`league`), replayed exactly as the season builds it. The seat's own
// games depend on the user's calls, his chart and his staff, and the console's play clock runs on real time, so the
// whole game cannot be played again. They keep their play records and what the resolver took at each snap beside
// them (`seat`: both game-day teams, delta-coded play to play, and the weather), and each play is resolved again
// on open to draw its paths. A record keeps a hash of the resolver's result in place of the result itself (more
// than half its bytes), which the replay puts back; a play that does not resolve to its hash stops the replay.
// Measured 2026-11-30 (test/play/film-catalogue-seat.test.ts): a staff-run seat game of 176 plays is 135 KB
// stored (259 KB with whole records), so about 2.3 MB a 17-game season of
// the user's games, beside the full film of the recent ones in the seat's film room (film-save.ts).
//
// Storage. Each save has its own shelf (platform `filmShelf`, beside the save file, never inside the career save's
// database, which the browser writes whole on every flush). A week's games go in part `<season>.w<week>`; when a
// season ends its weeks are merged into part `<season>.season` with one player pool, and the week parts removed.
import { ENGINE_VERSION, flow, stats } from '@gm/engine-game';
import { snapshot } from '@gm/store';
import type { Environment, GameDeps, GameInput, PlayInput, PlayRecord, Resolver, SimTeam } from '@gm/schema';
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
  /** A game of the seat's league, played by the season session: replayed from its fixture as the season builds it. */
  readonly league?: LeagueGame;
  /** The seat's own game: its play records and what the resolver took at each snap (`teams` is the kickoff's). */
  readonly seat?: SeatGameFilm;
}

/** A seat-league game's fixture and each side's staff book (season-session `booksOf`). */
export interface LeagueGame {
  readonly fixture: seasons.Fixture;
  readonly books?: seasons.GameBooks;
}

/** A play the seat's game resolved: the resolver's input beside the record's own situation and calls. */
export interface PlayTake {
  readonly teams: readonly [SimTeam, SimTeam];
  readonly environment: Environment;
  readonly repeat?: PlayInput['repeat'];
}

type DrawnPlay = NonNullable<ReturnType<NonNullable<seasons.StarterContentOptions['extraPlays']>>>;

/**
 * A seat play's record without what the resolver produced (`truth`, `deltas`: more than half a record's bytes), which
 * the replay resolves again; `check` is a hash of them, so a replay that resolves the play differently is caught.
 */
export type ThinRecord = Omit<PlayRecord, 'truth' | 'deltas'> & { readonly check: string };

export interface SeatGameFilm {
  /** Thin where the resolver's take is kept (the replay rebuilds it), whole where it is not. */
  readonly records: readonly (ThinRecord | PlayRecord)[];
  /** One per record, in order; null where the resolver took no input for that record. */
  readonly takes: readonly (PlayTake | null)[];
  /** Plays the seat drew in the play designer that the game ran, by content id. */
  readonly drawn?: Readonly<Record<string, DrawnPlay>>;
}

/** The catalogue's list row: everything but the teams and the film. */
export type CatalogueRow = Omit<CatalogueGame, 'teams' | 'league' | 'seat'> & { readonly kind: 'replay' | 'seat' };

/**
 * Keeps what the resolver takes at each snap of a seat game (the teams and the weather), for the catalogue's seat
 * entry. Wrap the game's resolver; `film(records)` pairs the takes with the game's records at the end.
 */
export function playRecorder(inner: Resolver): { readonly resolver: Resolver; film(records: readonly PlayRecord[], drawn?: Readonly<Record<string, DrawnPlay>>): SeatGameFilm } {
  const kept = new Map<number, PlayTake>();
  const resolver: Resolver = {
    id: inner.id, version: inner.version, mayProduceSavedResults: inner.mayProduceSavedResults,
    simulatePlay(input: PlayInput) {
      kept.set(input.situation.playNumber, { teams: input.teams, environment: input.environment, ...(input.repeat ? { repeat: input.repeat } : {}) });
      return inner.simulatePlay(input);
    },
  };
  return {
    resolver,
    film: (records, drawn) => {
      const takes = records.map((r) => kept.get(r.situation.playNumber) ?? null);
      const thin = records.map((r, i): ThinRecord | PlayRecord => {
        if (!takes[i]) return r;
        const { truth, deltas, ...rest } = r;
        return { ...rest, check: resultCheck(truth, deltas) };
      });
      return { records: thin, takes, ...(drawn && Object.keys(drawn).length ? { drawn } : {}) };
    },
  };
}

/** FNV-1a 32-bit over the JSON text of a play's truth and deltas, as 8 hex digits (a replay check, not security). */
function resultCheck(truth: PlayRecord['truth'], deltas: PlayRecord['deltas']): string {
  const text = JSON.stringify([truth, deltas]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/** A drawn-play lookup that keeps every play it hands out, for the seat entry's `drawn`. */
export function drawnRecorder(lookup: seasons.StarterContentOptions['extraPlays'] | null): { readonly lookup: seasons.StarterContentOptions['extraPlays'] | undefined; readonly used: Record<string, DrawnPlay> } {
  const used: Record<string, DrawnPlay> = {};
  if (!lookup) return { lookup: undefined, used };
  return { lookup: (id) => { const p = lookup(id); if (p) used[id] = p; return p; }, used };
}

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

// ---- Encoding: one pool per part ----

// The pool holds each distinct player (game-day state aside) and each distinct staff book once, as JSON text.
type GameDay = SimTeam['players'][number]['gameDay'];
type PlayerRef = readonly [number, GameDay];
interface StoredTeam { readonly rest: Omit<SimTeam, 'players'>; readonly players: readonly PlayerRef[] }
/** A take's side: `r` the team's own fields when they changed, `p` its players, 0 where the previous take's is the same. */
interface StoredSide { readonly r?: Omit<SimTeam, 'players'>; readonly p: readonly (PlayerRef | 0)[] }
interface StoredTake { readonly t: readonly [StoredSide, StoredSide]; readonly e?: Environment; readonly x?: PlayInput['repeat'] }
interface StoredSeat { readonly records: SeatGameFilm['records']; readonly takes: readonly (StoredTake | null)[]; readonly drawn?: SeatGameFilm['drawn'] }
interface StoredLeague { readonly fixture: seasons.Fixture; readonly books?: readonly [number | null, number | null] }
interface StoredGame extends Omit<CatalogueGame, 'teams' | 'league' | 'seat'> {
  readonly teams?: readonly [StoredTeam, StoredTeam];
  readonly league?: StoredLeague;
  readonly seat?: StoredSeat;
}
interface StoredPart { readonly v: number; readonly pool: readonly string[]; readonly games: readonly StoredGame[] }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A part's bytes before compression: the games with every distinct player and book stored once. */
export function encodePart(games: readonly CatalogueGame[]): Uint8Array {
  const pool: string[] = [];
  const index = new Map<string, number>();
  const put = (v: unknown): number => {
    const key = JSON.stringify(v);
    let i = index.get(key);
    if (i === undefined) { i = pool.length; pool.push(key); index.set(key, i); }
    return i;
  };
  const refs = (t: SimTeam): PlayerRef[] => t.players.map((p): PlayerRef => { const { gameDay, ...still } = p; return [put(still), gameDay]; });
  const team = (t: SimTeam): StoredTeam => { const { players: _p, ...rest } = t; return { rest, players: refs(t) }; };
  const seat = (f: SeatGameFilm): StoredSeat => {
    let prev: readonly [StoredTeam, StoredTeam] | null = null;
    let env: Environment | null = null;
    const takes = f.takes.map((k): StoredTake | null => {
      if (!k) return null;
      const now = [team(k.teams[0]), team(k.teams[1])] as const;
      const side = (s: 0 | 1): StoredSide => {
        const before = prev?.[s];
        const p = now[s].players.map((r, i) => (before && i < before.players.length && same(before.players[i], r) ? 0 as const : r));
        return before && same(before.rest, now[s].rest) ? { p } : { r: now[s].rest, p };
      };
      const out: StoredTake = { t: [side(0), side(1)], ...(env && same(env, k.environment) ? {} : { e: k.environment }), ...(k.repeat ? { x: k.repeat } : {}) };
      prev = now; env = k.environment;
      return out;
    });
    return { records: f.records, takes, ...(f.drawn ? { drawn: f.drawn } : {}) };
  };
  const stored: StoredGame[] = games.map((g) => {
    const { teams, league, seat: s, ...rest } = g;
    return {
      ...rest,
      ...(teams ? { teams: [team(teams[0]), team(teams[1])] as const } : {}),
      ...(league ? { league: { fixture: league.fixture, ...(league.books ? { books: [league.books[0] ? put(league.books[0]) : null, league.books[1] ? put(league.books[1]) : null] as const } : {}) } } : {}),
      ...(s ? { seat: seat(s) } : {}),
    };
  });
  return snapshot.utf8(JSON.stringify({ v: VERSION, pool, games: stored } satisfies StoredPart));
}

export function decodePart(raw: Uint8Array): CatalogueGame[] {
  const part = JSON.parse(snapshot.fromUtf8(raw)) as StoredPart;
  if (part.v !== VERSION) throw new Error(`film catalogue: part version ${part.v}, this build reads ${VERSION}`);
  const parsed = new Map<number, unknown>();
  const at = <T>(i: number): T => { let v = parsed.get(i); if (v === undefined) { v = JSON.parse(part.pool[i]!); parsed.set(i, v); } return v as T; };
  const players = (refs: readonly PlayerRef[]) => refs.map(([i, gameDay]) => ({ ...at<Omit<SimTeam['players'][number], 'gameDay'>>(i), gameDay }));
  const team = (t: StoredTeam): SimTeam => ({ ...t.rest, players: players(t.players) }) as SimTeam;
  const seat = (f: StoredSeat): SeatGameFilm => {
    let prev: [StoredTeam, StoredTeam] | null = null;
    let env: Environment | null = null;
    const takes = f.takes.map((k): PlayTake | null => {
      if (!k) return null;
      const side = (s: 0 | 1): StoredTeam => {
        const before = prev?.[s];
        const rest = k.t[s].r ?? before?.rest;
        if (!rest) throw new Error('film catalogue: a seat take has no team before it');
        return { rest, players: k.t[s].p.map((r, i) => (r === 0 ? before!.players[i]! : r)) };
      };
      const now: [StoredTeam, StoredTeam] = [side(0), side(1)];
      env = k.e ?? env;
      if (!env) throw new Error('film catalogue: a seat take has no weather before it');
      prev = now;
      return { teams: [team(now[0]), team(now[1])], environment: env, ...(k.x ? { repeat: k.x } : {}) };
    });
    return { records: f.records, takes, ...(f.drawn ? { drawn: f.drawn } : {}) };
  };
  return part.games.map((g) => {
    const { teams, league, seat: s, ...rest } = g;
    return {
      ...rest,
      ...(teams ? { teams: [team(teams[0]), team(teams[1])] as const } : {}),
      ...(league ? { league: { fixture: league.fixture, ...(league.books ? { books: [league.books[0] === null ? null : at(league.books[0]), league.books[1] === null ? null : at(league.books[1])] as unknown as seasons.GameBooks } : {}) } } : {}),
      ...(s ? { seat: seat(s) } : {}),
    };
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
    return (await this.season(season)).map(({ teams: _t, league: _l, seat, ...row }) => ({ ...row, kind: seat ? 'seat' : 'replay' }));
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

/** Whether this build can rebuild the game's film: the engine that played it. */
export function replayable(g: Pick<CatalogueGame, 'engine' | 'resolverId'>): boolean { return g.engine === engineOf(g.resolverId); }

/**
 * Whether the game's resolver drew the players' paths. The reference resolver (the played past's, PR 605) settles a
 * play without moving anyone, so its games have no film to draw: they open as their play-by-play.
 */
export function drawsPaths(g: Pick<CatalogueGame, 'resolverId'>): boolean { return g.resolverId !== 'reference'; }

/** One line of a replayed game's play-by-play. */
export interface PlayBookLine { readonly playNumber: number; readonly period: number; readonly clock: string; readonly down: string; readonly ball: string; readonly text: string }

const ORD = ['', '1st', '2nd', '3rd', '4th'];
/**
 * A replayed game's play-by-play (J11.9.1 text), every play in order. Players are named by position and number
 * (a played-past game runs on placeholder rosters, whose players carry only a number); `teamName` takes the side, home 0.
 */
export function playBook(r: Pick<ReplayedGame, 'records' | 'input' | 'geometry' | 'params'>, teamName: (side: 0 | 1) => string): PlayBookLine[] {
  const who = new Map<number, string>();
  for (const t of r.input.teams) for (const pl of t.players) who.set(pl.playerId, /^[A-Z]{1,4}\d?$/.test(pl.position) ? `${pl.position} #${pl.jersey}` : `#${pl.jersey}`);
  const names = { playerName: (id: number) => who.get(id) ?? `player ${id}`, teamName: (side: 0 | 1) => teamName(side) };
  const deps = { geometry: r.geometry, params: r.params };
  return r.records.map((rec, i) => {
    const row = stats.playByPlay(rec, r.records[i + 1] ?? null, deps);
    const sit = rec.situation;
    const t = Math.floor(sit.clockTenths / 10);
    const down = row.down ? `${ORD[row.down] ?? `${row.down}th`} & ${row.goalToGo ? 'Goal' : Math.max(1, Math.round(row.distanceYd ?? 0))}` : '';
    let text: string;
    try { text = stats.renderPlayText(row, names as never); } catch { text = row.resultType.replace(/_/g, ' '); }
    return { playNumber: sit.playNumber, period: sit.period, clock: `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`, down, ball: teamName(row.offense as 0 | 1), text };
  });
}

/** A replayed game: what the film room files (week-loop film-room `file`). */
export interface ReplayedGame {
  readonly records: readonly PlayRecord[];
  readonly input: GameInput;
  readonly geometry: GameDeps['geometry'];
  readonly params: GameDeps['params'];
  readonly score: readonly [number, number];
  /** The play's drawn path (null for a play the replay could not draw). */
  trajectory(playNumber: number): ReturnType<ReturnType<typeof liveTap>['trajectory']>;
}

/**
 * Plays a catalogue game again on this engine, with every play's path kept. Throws when the engine differs or the
 * replay does not end on the stored score (the catalogue never shows a different game as this one); a seat game
 * throws when a play does not resolve to its record.
 */
export function replayGame(g: CatalogueGame): ReplayedGame {
  if (!replayable(g)) throw new Error(`film catalogue: game ${g.gameId} of ${g.seasonYear} was played on "${g.engine}", this build is "${engineOf(g.resolverId)}"`);
  const core = seasons.createRealGameCore(g.ruleSetId, { resolver: g.resolverId });
  // A seat-league game's input as the season builds it (other-games `playWithKit`), its game-day teams in place.
  const leagueInput = (l: LeagueGame): GameInput => {
    const base = seasons.fixtureInput(core, l.fixture, g.seedHex);
    return g.teams ? { ...base, teams: g.teams as unknown as GameInput['teams'] } : base;
  };
  if (g.seat) return replaySeat(g, g.seat, core, g.league ? leagueInput(g.league) : seasons.historyGameInput(core, g.gameId, g.seedHex, g.teams ? { teams: g.teams } : undefined));
  const input = g.league ? leagueInput(g.league) : seasons.historyGameInput(core, g.gameId, g.seedHex, g.teams ? { teams: g.teams, ...(g.surfaceType ? { surfaceType: g.surfaceType } : {}) } : undefined);
  const deps = core.deps(input, undefined, g.league?.books);
  const tap = liveTap(deps.resolver);
  const result = flow.simulateGame(input, { ...deps, resolver: tap.resolver });
  const score = [result.final.score[0], result.final.score[1]] as const;
  if (score[0] !== g.score[0] || score[1] !== g.score[1]) throw new Error(`film catalogue: game ${g.gameId} of ${g.seasonYear} replays ${score[0]}-${score[1]}, the record says ${g.score[0]}-${g.score[1]}`);
  return { records: result.records, input, geometry: deps.geometry, params: core.params, score, trajectory: (n) => tap.trajectory(n) };
}

/** The seat's game: each play resolved again from what it took at the snap, to draw its paths. */
function replaySeat(g: CatalogueGame, f: SeatGameFilm, core: seasons.RealGameCore, input: GameInput): ReplayedGame {
  const drawn = f.drawn;
  const deps = core.deps(input, drawn ? { extraPlays: (id) => drawn[id] } : undefined);
  const tap = liveTap(deps.resolver);
  const records = f.records.map((rec, i): PlayRecord => {
    const k = f.takes[i];
    if (!k) {
      if (!('truth' in rec)) throw new Error(`film catalogue: play ${rec.situation.playNumber} of game ${g.gameId} of ${g.seasonYear} keeps neither its result nor its take`);
      return rec;
    }
    const res = tap.resolver.simulatePlay({
      rules: deps.rules, params: deps.params, situation: rec.situation, calls: rec.calls, teams: k.teams, environment: k.environment,
      geometry: deps.geometry, streams: deps.streams, math: deps.math, options: { detail: 'full' }, ...(k.repeat ? { repeat: k.repeat } : {}),
    });
    const ok = 'check' in rec ? resultCheck(res.truth, res.deltas as PlayRecord['deltas']) === rec.check : same(res.truth, rec.truth);
    if (!ok) throw new Error(`film catalogue: play ${rec.situation.playNumber} of game ${g.gameId} of ${g.seasonYear} does not resolve to its record`);
    if (!('check' in rec)) return rec;
    const { check: _c, ...rest } = rec;
    return { ...rest, truth: res.truth, deltas: res.deltas } as PlayRecord;
  });
  return { records, input, geometry: deps.geometry, params: core.params, score: g.score, trajectory: (n) => tap.trajectory(n) };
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
