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
//   - The room lives in memory for the session: the save has no film tables yet (CR-G63-1).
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

export class SeatFilmRoom {
  readonly room: FilmRoom;
  private readonly seed: ReturnType<typeof seedFromHex>;
  private readonly games: number[] = [];

  constructor(readonly teamId: number, seedHex: string) {
    this.room = new FilmRoom(teamId);
    this.seed = seedFromHex(seedHex);
  }

  /** Game ids filed, oldest first. */
  get gameIds(): readonly number[] { return this.games; }
  /** Plays on film: zero when the games filed drew no paths (the reference resolver draws none). */
  get plays(): number { return this.room.library.size; }

  /** Error snaps of each game filed, newest first, for the correction list's repeat count (N1.5.1). */
  private readonly errorsByGame: ErrorSnap[][] = [];
  /** Opponent of each game filed, for the game pickers. */
  private readonly opponents = new Map<number, number>();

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
    this.opponents.set(gameId, ids[0] === this.teamId ? ids[1] : ids[0]);
    if (filed.length) this.staffReview(gameId, filed);
    return n;
  }

  /**
   * The staff's film work on one game: a sheet for every club player who took a snap, a responsibility line on
   * every failed play, and the ranked correction list. The graders are the average stand-in position coach,
   * accuracy at the middle of the N1.3.2 band (Assumption, like the other average staff stand-ins).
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
    this.room.corrections.set(gameId, buildCorrections(errors, this.errorsByGame));
    this.errorsByGame.unshift(errors);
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
  }
}

/** The read models' data schemas only label the registry's output; these builders are called directly. */
const NO_SCHEMAS = { play: null, playList: null, gradeSheet: null, corrections: null, cutUps: null } as unknown as FilmModelSchemas;
const PASS = { safeParse: (v: unknown) => ({ success: true as const, data: v }) };
const PASS_SPECS = FILM_COMMAND_TABLE.map((c) => ({ ...c, payload: PASS })) as unknown as readonly CommandSpec[];
