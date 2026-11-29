// The seat's film room in the career save (play/film-save.ts, P5.4.1): a filed game's film and the film work go
// into table career_film compressed, come back identical, are written once per game, and the user-film window
// drops games past it. Paths here are stand-ins of a real path's size (11,200 B, P2.2.2) with real byte variety
// from the play records, so the size check is not flattered by zero bytes.
import { describe, it, expect } from 'vitest';
import initSqlJs from 'sql.js';
import { SqlJsDriver, snapshot } from '@gm/store';
import { season as seasons } from '@gm/world';
import { field } from '@gm/engine-core';
import type { TrajectoryRecord } from '@gm/schema';
import { SeatFilmRoom } from '../../src/week-loop/film-room.ts';
import { readFilm, writeFilm, filmBytes } from '../../src/play/film-save.ts';

function pathOf(n: number): TrajectoryRecord {
  // A smooth walk like a tracked player's positions: neighbouring bytes differ by small steps.
  const b = new Uint8Array(11_200);
  let x = (n * 37) & 255;
  for (let i = 0; i < b.length; i++) { x = (x + ((i * 7 + n) % 5) - 2) & 255; b[i] = x; }
  return { formatVersion: 0, firstTick: 0, tickCount: 3, buffer: b };
}

describe('film save', () => {
  it('round-trips the film room, writes each game once, and prunes by season window', async () => {
    const SQL = await initSqlJs();
    const driver = await SqlJsDriver.open(SQL);
    const game = seasons.createRealGameCore('pro_2026');
    const geometry = field.fieldGeometry(game.rules);
    const room = new SeatFilmRoom(3, '00ff00ff00ff00ff');
    const fileGame = (gameId: number, season: number) => {
      room.season = season;
      const fixture = { gameId, week: 1, phase: 'regular' as const, home: 3, away: 9, neutralSite: false, conferenceGame: false, dayIndex: null, kickoffMinute: null, postKey: null };
      const input = seasons.fixtureInput(game, fixture, '00ff00ff00ff00ff');
      const res = game.simulate(input);
      return room.file({ records: res.records, geometry, params: game.params, input, trajectory: pathOf, teams: [3, 9] });
    };
    const plays = fileGame(11, 2026);
    expect(plays).toBeGreaterThan(100);
    const id = room.list('{}').rows[0]!.playId;
    room.send('FilmTagPlay', { playId: id, tag: 'third_down_review' });
    room.makeReel(room.cutups().templates[0]!.id);
    const c = room.corrections(11).shown[0]!;
    room.send('FilmSetCorrection', { gameId: 11, correctionId: c.id, state: 'accepted' });

    const codec = snapshot.defaultCodec();
    expect(await writeFilm(driver, room, codec)).toBe(3); // rows, paths, work
    expect(await writeFilm(driver, room, codec)).toBe(1); // only the work again
    const bytes = await filmBytes(driver);
    // Stand-in paths: the real size is measured on tick-engine film in the app-root test (2.2 MB a game bound).
    expect(bytes).toBeGreaterThan(0);

    const back = (await readFilm(driver))!;
    expect(back.teamId).toBe(3);
    expect(back.gameIds).toEqual([11]);
    expect(back.geometry).toEqual(room.geometry);
    expect(back.list('{}')).toEqual(room.list('{}'));
    expect(back.play(id)).toEqual(room.play(id));
    expect(back.play(id).annotation.tags).toContain('third_down_review');
    expect(back.corrections(11)).toEqual(room.corrections(11));
    expect(back.cutups()).toEqual(room.cutups());
    expect(back.filmGames()).toEqual(room.filmGames());
    const p = room.gradedPlayers(11)[0]!;
    expect(back.sheet(11, p.personId, 'decimal')).toEqual(room.sheet(11, p.personId, 'decimal'));
    expect(JSON.stringify(back.save())).toBe(JSON.stringify(room.save()));

    // Next season, then the compact window (1 season) drops 2026.
    fileGame(12, 2027);
    expect(room.prune(2027, 3)).toEqual([]);
    expect(room.prune(2027, 1)).toEqual([11]);
    expect(room.gameIds).toEqual([12]);
    expect(room.list('{}').rows.every((r: { gameId: number }) => r.gameId === 12)).toBe(true);
    await writeFilm(driver, room, codec);
    const again = (await readFilm(driver))!;
    expect(again.gameIds).toEqual([12]);
    expect(again.filmGames().map((g) => g.gameId)).toEqual([12]);
  });

  it('a save without film reads as none', async () => {
    const SQL = await initSqlJs();
    expect(await readFilm(await SqlJsDriver.open(SQL))).toBeNull();
  });
});
