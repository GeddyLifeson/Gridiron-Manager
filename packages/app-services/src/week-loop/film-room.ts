// The seat's own film room (N1, item 2d): every game the user calls on the console is filed play by play into
// a G-63 FilmRoom, with the trajectories the resolver drew, so the film viewer, cut-ups and tagging screens
// show the club's own games. The film filter (read-models/film `filmRecord`) is the only way a play reaches
// a screen: the seat's own unit's coaching fields come from its calls, the opponent's are charted by the
// staff at the H2.1.2 tagging accuracy, and no truth leaves.
//
// After each game is filed the staff do their Monday film work (N1.3.2, N1.4.1, N1.5.1): the position
// coaches grade every one of the club's players on every snap, attribute each failed play, and the
// correction list is built from those lines and the minus grades, with repeats counted over earlier games.
// The user can regrade, reassign and accept or dismiss on the film screens.
//
// A game the staff coached (delegated) is filed the same way when the season taps its resolver
// (SeasonPlay.staffGameTap, the app's season port does).
//
// Not here yet:
//   - Other clubs' games: the archive keeps charting rows only (week-loop film.ts); a viewer reel of them
//     needs `rebuildFilm` with a tapped resolver.
//
// The room is saved (`save`/`restore`, written by play/film-save.ts into its own compressed table): each game's
// film records go once, as a row blob and a path blob, and the staff's and the user's film work (sheets, lines,
// corrections, cut-ups, notes) as one part rewritten on each save. It carries from season to season (the host
// keeps one room for the career's seat team); `prune` drops games older than the save's user-film window
// (P5.4.1, store.retention.<profile>.userFilm).
import { stats } from '@gm/engine-game';
import { tendencies } from '@gm/models';
import { seedFromHex } from '@gm/engine-core';
import { TICKS_PER_SECOND, type GameInput, type PlayRecord, type TrajectoryRecord } from '@gm/schema';
import {
  FilmRoom, filmReadModels, filmRecord, staffGradeSheet, staffResponsibility, playFailed, buildCorrections, minusGradeErrors, reelFromTemplate,
  STANDARD_REELS, param as filmParam, type FilmModelSchemas, type FilmSource, type FilmRecord, type ErrorSnap, type Grader, type Unit,
} from '../read-models/film/index.ts';
import { FILM_COMMAND_TABLE, applyFilmCommand } from '../commands/film/index.ts';
import type { CommandSpec } from '@gm/schema';
import { liveSlots } from '../presentation/live/index.ts';
import type { GameCallingSession } from '../commands/game-calling/index.ts';
import { P } from './params.ts';
import { encodePlain, decodePlain } from '../play/plain.ts';
import { causesOf } from '../play/gameday-seat.ts';
import { seats } from '@gm/career';
import { correctionKey, type CorrectionFeed, type CorrectionTaught, type WeekCorrection } from './film-corrections.ts';

/** One finished game the user called: its play records, field, params, input and each play's drawn path. */
export interface CalledGame {
  readonly records: readonly PlayRecord[];
  readonly geometry: GameCallingSession['geometry'];
  readonly params: GameCallingSession['params'];
  readonly input: GameInput;
  /**
   * The season's team ids of the two sides, home first. The game input numbers its teams by side (1 and 2) for
   * placeholder rosters, so the room files plays under these ids; without them, the input's own ids.
   */
  readonly teams?: readonly [number, number];
  trajectory(playNumber: number): TrajectoryRecord | null;
}

/** A game's film records with each path cut out into one byte blob (the save stores the two compressed). */
export interface FilmGameSave {
  readonly gameId: number;
  readonly season: number;
  readonly opponentId: number;
  readonly order: number;
  readonly records: readonly (Omit<FilmRecord, 'trajectory'> & { trajectory: { formatVersion: number; firstTick: number; tickCount: number; offset: number; length: number } })[];
  readonly paths: Uint8Array;
}

/** The film room's work beside the games: plain JSON (maps and sets tagged, play/plain.ts). */
export interface FilmWorkSave {
  readonly version: 1;
  readonly teamId: number;
  readonly seedHex: string;
  readonly games: readonly { gameId: number; season: number; opponentId: number }[];
  readonly errorsByGame: readonly (readonly ErrorSnap[])[];
  readonly geometry: unknown;
  readonly room: unknown;
  /** Accepted corrections carried out in the week (N1.5.1), by `gameId:id`. Absent in saves before it. */
  readonly taught?: readonly (readonly [string, CorrectionTaught])[];
  /** The engine failure kinds behind each correction (truth, never shown), by `gameId:id`. Absent in saves before it. */
  readonly failures?: readonly (readonly [string, readonly { readonly personId: number; readonly kind: string }[]])[];
}

export interface FilmRoomSave { readonly work: FilmWorkSave; readonly games: readonly FilmGameSave[] }

export class SeatFilmRoom {
  readonly room: FilmRoom;
  private readonly seed: ReturnType<typeof seedFromHex>;
  private readonly games: number[] = [];
  /** Season of each game filed, for retention. */
  private readonly seasons = new Map<number, number>();
  /** The season a game filed now belongs to (the host sets it as seasons turn over). */
  season = 0;

  constructor(readonly teamId: number, readonly seedHex: string) {
    this.room = new FilmRoom(teamId);
    this.seed = seedFromHex(seedHex);
  }

  /** Bumped whenever the room's film or work changes, so a host saves only when something moved. */
  version = 0;
  /** The field the club's games are drawn on, from the last game filed (null until the first). */
  geometry: CalledGame['geometry'] | null = null;

  /** Game ids filed, oldest first. */
  get gameIds(): readonly number[] { return this.games; }
  /** Plays on film: zero when the games filed drew no paths (the reference resolver draws none). */
  get plays(): number { return this.room.library.size; }

  /** Error snaps of each game filed, newest first, for the correction list's repeat count (N1.5.1). */
  private readonly errorsByGame: ErrorSnap[][] = [];
  /** Opponent of each game filed, for the game pickers. */
  private readonly opponents = new Map<number, number>();
  /** Accepted corrections the week carried out (N1.5.1 to H4 and H3), by `gameId:id`. */
  private readonly taughtAt = new Map<string, CorrectionTaught>();
  /**
   * The engine's failure kinds behind each correction (J6 contests lost, J4.5.3 mental errors, tackles, fouls: the
   * same kinds as the sideline's corrections, gameday-seat `causesOf`), read from the plays' truth when the game is
   * filed. Truth: only `repeatScales` reads it, for the engine; no screen does.
   */
  private readonly failures = new Map<string, { personId: number; kind: string }[]>();

  /** Files every play of a finished game (on the console or staff-run) that has a trajectory; returns the plays filed. */
  file(g: CalledGame): number {
    const records = g.records;
    if (!records.length) return 0;
    const gameId = records[0]!.gameId;
    if (this.games.includes(gameId)) return 0;
    const deps = { geometry: g.geometry, params: g.params };
    const teams = g.input.teams;
    const ids: [number, number] = g.teams ? [g.teams[0], g.teams[1]] : [teams[0].teamId, teams[1].teamId];
    const charter = { personId: 0, accuracy: tendencies.tagAccuracy(P('staff.taggerSkill'), P('staff.disguise')) };
    let n = 0;
    const filed: { src: FilmSource; rec: FilmRecord }[] = [];
    records.forEach((r, i) => {
      const trajectory = g.trajectory(r.situation.playNumber);
      if (!trajectory) return;
      const sit = r.situation;
      const src: FilmSource = {
        gameId: r.gameId, playNumber: r.index, kind: 'game', teams: ids, ticksPerSecond: TICKS_PER_SECOND,
        trajectory, slots: liveSlots(r, teams), row: stats.playByPlay(r, records[i + 1] ?? null, deps), calls: r.calls, truth: r.truth,
        hash: tendencies.hashOf(sit.ballY, sit.attackDir === 1 ? 1 : -1, g.geometry),
        lineOfScrimmageX: sit.ballX, lineToGainX: sit.lineToGainX ?? null, assignments: [], callValue: null,
      };
      const rec = filmRecord(src, { viewerTeamId: this.teamId, seed: this.seed, charter, charted: true });
      this.room.library.add(rec, this.games.length + 1);
      filed.push({ src, rec });
      n++;
    });
    this.games.push(gameId);
    this.seasons.set(gameId, this.season);
    if (n) this.geometry = g.geometry;
    this.opponents.set(gameId, ids[0] === this.teamId ? ids[1] : ids[0]);
    if (filed.length) this.staffReview(gameId, filed);
    this.version++;
    return n;
  }

  // ---- the save (P5.4.1: the user's own film is stored outright, in the user-film window) ----

  /** The season each game was filed in. */
  seasonOf(gameId: number): number | undefined { return this.seasons.get(gameId); }

  /** Drops games filed before the window of `window` seasons ending at `currentSeason` (null keeps all). Returns the games dropped. */
  prune(currentSeason: number, window: number | null): number[] {
    if (window === null) return [];
    const drop = this.games.filter((g) => (this.seasons.get(g) ?? currentSeason) <= currentSeason - window);
    if (!drop.length) return [];
    const gone = new Set(drop);
    for (const g of drop) {
      this.room.library.dropGame(g);
      this.room.corrections.delete(g);
      for (const k of [...this.room.sheets.keys()]) if (Number(k.split(':')[0]) === g) this.room.sheets.delete(k);
      this.seasons.delete(g);
      this.opponents.delete(g);
      for (const k of [...this.taughtAt.keys()]) if (Number(k.split(':')[0]) === g) this.taughtAt.delete(k);
      for (const k of [...this.failures.keys()]) if (Number(k.split(':')[0]) === g) this.failures.delete(k);
    }
    const playGone = (id: string) => !this.room.library.get(id);
    for (const [id] of this.room.responsibility) if (playGone(id)) this.room.responsibility.delete(id);
    for (const [id, c] of this.room.cutups) this.room.cutups.set(id, { ...c, playIds: c.playIds.filter((p) => !playGone(p)) });
    const keep = this.games.filter((g) => !gone.has(g));
    this.games.length = 0;
    this.games.push(...keep);
    // The repeat counts look back over the games still kept.
    this.errorsByGame.splice(keep.length);
    this.modelsMade = null;
    this.version++;
    return drop;
  }

  /** Marks the room changed after a film command (the screens' edits are saved with it). */
  touch(): void { this.version++; }

  /** The game ids whose film is stored with this room. */
  savedGames(): readonly number[] { return this.games.filter((g) => this.room.library.all().some((r) => r.gameId === g)); }

  /** One game's film for the save, or null when it has no plays on film. */
  saveGame(gameId: number): FilmGameSave | null {
    const recs = this.room.library.all().filter((r) => r.gameId === gameId).sort((a, b) => a.playNumber - b.playNumber);
    if (!recs.length) return null;
    let total = 0;
    for (const r of recs) total += r.trajectory.buffer.length;
    const paths = new Uint8Array(total);
    let at = 0;
    const records = recs.map((r) => {
      const { buffer, ...t } = r.trajectory;
      paths.set(buffer, at);
      const out = { ...r, trajectory: { ...t, offset: at, length: buffer.length } };
      at += buffer.length;
      return out;
    });
    return { gameId, season: this.seasons.get(gameId) ?? this.season, opponentId: this.opponents.get(gameId) ?? -1, order: this.games.indexOf(gameId) + 1, records, paths };
  }

  /** The room's work beside the games' film. */
  saveWork(): FilmWorkSave {
    const r = this.room;
    return {
      version: 1, teamId: this.teamId, seedHex: this.seedHex,
      games: this.games.map((gameId) => ({ gameId, season: this.seasons.get(gameId) ?? this.season, opponentId: this.opponents.get(gameId) ?? -1 })),
      errorsByGame: this.errorsByGame, geometry: encodePlain(this.geometry),
      room: encodePlain({
        library: r.library.dumpWork(), sheets: r.sheets, responsibility: r.responsibility, corrections: r.corrections,
        cutups: r.cutups, policies: r.policies, watched: r.watched,
      }),
      taught: [...this.taughtAt.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
      failures: [...this.failures.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    };
  }

  save(): FilmRoomSave {
    return { work: this.saveWork(), games: this.savedGames().map((g) => this.saveGame(g)!).filter(Boolean) };
  }

  /** The room a save holds: games' film first, then the work (notes, grades, corrections) on top. */
  static restore(s: FilmRoomSave): SeatFilmRoom {
    const w = s.work;
    if (w.version !== 1) throw new Error(`film save: version ${String(w.version)} is not supported`);
    const f = new SeatFilmRoom(w.teamId, w.seedHex);
    for (const g of w.games) { f.games.push(g.gameId); f.seasons.set(g.gameId, g.season); f.opponents.set(g.gameId, g.opponentId); f.season = Math.max(f.season, g.season); }
    for (const g of s.games) {
      for (const r of g.records) {
        const { offset, length, ...t } = r.trajectory;
        f.room.library.add({ ...r, trajectory: { ...t, buffer: g.paths.slice(offset, offset + length) } } as FilmRecord, g.order);
      }
    }
    f.errorsByGame.push(...w.errorsByGame.map((e) => [...e]));
    f.geometry = (decodePlain(w.geometry) ?? null) as SeatFilmRoom['geometry'];
    const room = decodePlain(w.room) as {
      library: Parameters<FilmRoom['library']['loadWork']>[0]; sheets: FilmRoom['sheets']; responsibility: FilmRoom['responsibility'];
      corrections: FilmRoom['corrections']; cutups: FilmRoom['cutups']; policies: FilmRoom['policies']; watched: FilmRoom['watched'];
    };
    f.room.library.loadWork(room.library);
    for (const [k, v] of room.sheets) f.room.sheets.set(k, v);
    for (const [k, v] of room.responsibility) f.room.responsibility.set(k, v);
    for (const [k, v] of room.corrections) f.room.corrections.set(k, v);
    for (const [k, v] of room.cutups) f.room.cutups.set(k, v);
    for (const [k, v] of room.policies) f.room.policies.set(k, v);
    for (const [k, v] of room.watched) f.room.watched.set(k, v);
    for (const [k, v] of w.taught ?? []) f.taughtAt.set(k, v);
    for (const [k, v] of w.failures ?? []) f.failures.set(k, [...v]);
    return f;
  }

  /**
   * The staff's film work on one game: a sheet for every club player who took a snap, a responsibility line on
   * every failed play, and the ranked correction list. The graders are the average stand-in position coach,
   * accuracy at the middle of the N1.3.2 band, 0.825 (the band's ends are sourced from video-coding agreement studies,
   * F-film-0001/0002; their middle, F-film-0003, is 0.85: no study measures who caused a failed play directly).
   */
  private staffReview(gameId: number, filed: readonly { src: FilmSource; rec: FilmRecord }[]): void {
    const coach: Grader = { personId: 0, accuracy: (filmParam('staff.accuracyMin') + filmParam('staff.accuracyMax')) / 2, favourites: [], favouriteLean: 0 };
    const unitOf = (rec: FilmRecord): Unit => rec.base.odk === 'K' ? 'special_teams' : rec.viewerSide === rec.situation.offenseSide ? 'offense' : 'defense';
    const byPlay = new Map(filed.map((f) => [f.rec.playId, f.rec]));
    const conceptOf = (playId: string): string => {
      const r = byPlay.get(playId);
      if (!r) return 'unknown';
      const v = r.coaching.values;
      const unit = unitOf(r);
      return (unit === 'offense' ? v.concept ?? v.runScheme ?? v.protection : unit === 'defense' ? v.coverage ?? v.front ?? v.pressure : null) ?? r.base.playType;
    };
    const epaOf = (playId: string) => byPlay.get(playId)?.epa ?? 0;
    // Sheets: every club player on the field for at least one snap.
    const people = new Set<number>();
    for (const f of filed) for (const sl of f.rec.slots) if (sl.side === f.rec.viewerSide) people.add(sl.personId);
    const errors: ErrorSnap[] = [];
    const lined = new Set<string>();
    for (const f of filed) {
      if (!playFailed(f.src, this.teamId, f.rec.base.efficiency)) continue;
      const line = staffResponsibility(f.src, this.teamId, coach, this.seed);
      if (!line) continue;
      this.room.responsibility.set(f.rec.playId, line);
      lined.add(`${line.playId}|${line.personId}`);
      errors.push({ line, unit: unitOf(f.rec), concept: conceptOf(f.rec.playId), epa: f.rec.epa ?? 0 });
    }
    for (const personId of [...people].sort((a, b) => a - b)) {
      const sheet = staffGradeSheet(filed.map((f) => f.src), personId, coach, { seed: this.seed, gameId });
      if (!sheet.rows.length) continue;
      this.room.putSheet(sheet);
      const first = byPlay.get(sheet.rows[0]!.playId);
      const unit = first ? unitOf(first) : 'offense';
      for (const e of minusGradeErrors(sheet, unit, conceptOf, epaOf, sheet.grader)) if (!lined.has(`${e.line.playId}|${e.line.personId}`)) errors.push(e);
    }
    const list = buildCorrections(errors, this.errorsByGame);
    this.room.corrections.set(gameId, list);
    // The engine kinds behind each item: its players' failures on its plays, from the plays' truth.
    const srcOf = new Map(filed.map((f) => [f.rec.playId, f.src]));
    for (const c of list) {
      const who = new Set(c.personIds);
      const seen = new Set<string>();
      const out: { personId: number; kind: string }[] = [];
      for (const playId of c.playIds) {
        const src = srcOf.get(playId);
        if (!src) continue;
        for (const t of causesOf({ index: src.playNumber, truth: src.truth }, who)) {
          const k = `${t.playerId}|${t.kind}`;
          if (!seen.has(k)) { seen.add(k); out.push({ personId: t.playerId, kind: t.kind }); }
        }
      }
      if (out.length) this.failures.set(correctionKey(gameId, c.id), out);
    }
    this.errorsByGame.unshift(errors);
  }

  // ---- accepted corrections into the week (N1.5.1: H4 meetings, H3 practice; film-corrections.ts) ----

  /** Accepted corrections not yet carried out, newest game first, each game's items in list order. */
  pendingCorrections(): WeekCorrection[] {
    const out: WeekCorrection[] = [];
    for (const gameId of [...this.games].reverse()) {
      for (const c of this.room.corrections.get(gameId) ?? []) {
        const key = correctionKey(gameId, c.id);
        if (c.state !== 'accepted' || this.taughtAt.has(key)) continue;
        out.push({ key, gameId, id: c.id, unit: c.unit, concept: c.concept, cause: c.cause, fix: c.fix, personIds: c.personIds });
      }
    }
    return out;
  }

  /** Where and when an accepted correction was carried out, or null. */
  taughtOf(gameId: number, id: string): CorrectionTaught | null { return this.taughtAt.get(correctionKey(gameId, id)) ?? null; }

  /** Marks accepted corrections carried out (a meeting held, a practice run). Keys of items not accepted are ignored. */
  markTaught(keys: readonly string[], t: CorrectionTaught): void {
    const open = new Set(this.pendingCorrections().map((c) => c.key));
    let n = 0;
    for (const k of keys) if (open.has(k)) { this.taughtAt.set(k, { ...t, gamesFiled: this.games.length }); n++; }
    if (n) this.version++;
  }

  /**
   * The engine's repeat scales for the seat's next game (N1.5.1 "a corrected error repeats less"; engine
   * tick/repeat.ts, `PlayInput.repeat`): every player of a carried-out correction gets, on each failure kind the film
   * showed him make on its plays, the sourced feedback odds ratio (`corr.avgOddsRatio`, MA-95, the same size as a
   * right sideline correction for the average player). In force for `film.correction.effectGames` games filed after
   * it was carried out (Assumption). An uncorrected error is left as the engine draws it: N1.5.1's "1.5 times" has no
   * source (film `correction.uncorrectedRepeat` stays unapplied). Null when nothing is in force.
   */
  repeatScales(): Record<string, { kind: string; factor: number }[]> | null {
    const window = filmParam('correction.effectGames');
    const odds = seats.sp('corr.avgOddsRatio');
    const out: Record<string, { kind: string; factor: number }[]> = {};
    let any = false;
    for (const [key, t] of [...this.taughtAt.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (this.games.length - (t.gamesFiled ?? this.games.length) >= window) continue;
      for (const f of this.failures.get(key) ?? []) {
        const list = (out[String(f.personId)] ??= []);
        if (list.some((x) => x.kind === f.kind)) continue;
        list.push({ kind: f.kind, factor: odds });
        any = true;
      }
    }
    return any ? out : null;
  }

  /** The week's view of this room: what to carry out, and the note when it is carried out. */
  correctionFeed(): CorrectionFeed {
    return { pending: () => this.pendingCorrections(), taught: (keys, t) => this.markTaught(keys, t) };
  }

  // ---- what the film hub's pickers read ----

  /** Games on film, newest first, with the opponent and the plays filed. */
  filmGames(): { gameId: number; opponentId: number; plays: number }[] {
    const count = new Map<number, number>();
    for (const r of this.room.library.all()) count.set(r.gameId, (count.get(r.gameId) ?? 0) + 1);
    // A game whose resolver drew no paths (the reference resolver) has nothing to watch.
    return [...this.games].reverse().filter((gameId) => count.has(gameId)).map((gameId) => ({ gameId, opponentId: this.opponents.get(gameId) ?? -1, plays: count.get(gameId)! }));
  }

  /** The club's players with a sheet for a game: jersey, role on his most frequent snap, and who graded him. */
  gradedPlayers(gameId: number): { personId: number; jersey: number; role: string; snaps: number; grader: string }[] {
    const seen = new Map<number, { jersey: number; roles: Map<string, number> }>();
    for (const r of this.room.library.all()) {
      if (r.gameId !== gameId) continue;
      for (const sl of r.slots) {
        if (sl.side !== r.viewerSide) continue;
        const e = seen.get(sl.personId) ?? { jersey: sl.jersey, roles: new Map<string, number>() };
        e.roles.set(sl.role, (e.roles.get(sl.role) ?? 0) + 1);
        seen.set(sl.personId, e);
      }
    }
    const out: { personId: number; jersey: number; role: string; snaps: number; grader: string }[] = [];
    for (const [personId, e] of seen) {
      const sheet = this.room.sheet(gameId, personId);
      if (!sheet) continue;
      const role = [...e.roles.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
      out.push({ personId, jersey: e.jersey, role, snaps: sheet.snaps, grader: sheet.grader });
    }
    return out.sort((a, b) => a.role.localeCompare(b.role) || a.jersey - b.jersey);
  }

  /** Builds (or rebuilds) a standard reel (N1.2.2) of the club's own film into the cut-ups; returns its plays. */
  makeReel(templateId: string): number {
    const t = STANDARD_REELS.find((x) => x.id === templateId);
    if (!t) throw new Error(`no reel template ${templateId}`);
    const c = reelFromTemplate(this.room.library, t, this.teamId);
    const prev = this.room.cutups.get(c.id);
    this.room.cutups.set(c.id, prev ? { ...c, audience: prev.audience } : c);
    this.version++;
    return c.playIds.length;
  }

  // ---- what the film screens read and send (the five G-63 read models, built on this room) ----

  private modelsMade: ReturnType<SeatFilmRoom['makeModels']> | null = null;
  private get models() { return (this.modelsMade ??= this.makeModels()); }
  private makeModels() {
    return (() => {
    const [play, list, sheet, corrections, cutups] = filmReadModels(this.room, NO_SCHEMAS);
    const read = (m: (typeof filmReadModels extends (...a: never[]) => infer R ? R : never)[number] | undefined, p: object) => m!.build(null as never, p as never).data;
    return {
      play: (playId: string) => read(play, { playId }),
      list: (filter: string) => read(list, { filter }),
      sheet: (gameId: number, personId: number, scale: string) => read(sheet, { gameId, personId, scale }),
      corrections: (gameId: number) => read(corrections, { gameId }),
      cutups: () => read(cutups, {}),
    };
    })();
  }

  play(playId: string) { return this.models.play(playId); }
  list(filterJson: string) { return this.models.list(filterJson); }
  sheet(gameId: number, personId: number, scale: string) { return this.models.sheet(gameId, personId, scale); }
  corrections(gameId: number) { return this.models.corrections(gameId); }
  cutups() { return this.models.cutups(); }

  /**
   * One film command on this room. The payload schemas are owed to @gm/schema (CR-G63-0), so until they land
   * the payload is checked only for being an object; `applyFilmCommand` refuses a missing play or field.
   */
  send(type: string, payload: unknown): void {
    if (typeof payload !== 'object' || payload === null) throw new Error(`${type}: the payload is not an object`);
    applyFilmCommand(this.room, PASS_SPECS, type, payload);
    this.version++;
  }
}

/** The read models' data schemas only label the registry's output; these builders are called directly. */
const NO_SCHEMAS = { play: null, playList: null, gradeSheet: null, corrections: null, cutUps: null } as unknown as FilmModelSchemas;
const PASS = { safeParse: (v: unknown) => ({ success: true as const, data: v }) };
const PASS_SPECS = FILM_COMMAND_TABLE.map((c) => ({ ...c, payload: PASS })) as unknown as readonly CommandSpec[];
