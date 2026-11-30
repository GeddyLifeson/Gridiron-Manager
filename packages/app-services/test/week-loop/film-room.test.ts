// The seat's film room (week-loop/film-room.ts, item 2d): a called game's plays go through the film filter into
// a G-63 FilmRoom; the film screens read the five read models on it and send film commands to it. A bare
// simulate keeps no drawn paths, so each play's path here is a stand-in record (format 0, which the scrub copies);
// the film room files only plays that have one. The app-root test files real drawn paths from a console game.
import { describe, it, expect } from 'vitest';
import { season as seasons } from '@gm/world';
import { field } from '@gm/engine-core';
import type { TrajectoryRecord } from '@gm/schema';
import { SeatFilmRoom } from '../../src/week-loop/film-room.ts';

const PATH: TrajectoryRecord = { formatVersion: 0, firstTick: 0, tickCount: 3, buffer: new Uint8Array([1, 2, 3]) };

describe('seat film room', () => {
  for (const ruleSetId of ['pro_2026', 'college_2026']) {
    it(`${ruleSetId}: files a called game's drawn plays, lists, tags and cuts them, and keeps truth out`, () => {
      const game = seasons.createRealGameCore(ruleSetId);
      const fixture = { gameId: 11, week: 1, phase: 'regular' as const, home: 3, away: 9, neutralSite: false, conferenceGame: false, dayIndex: null, kickoffMinute: null, postKey: null };
      const input = seasons.fixtureInput(game, fixture, '00ff00ff00ff00ff');
      const res = game.simulate(input);
      const geometry = field.fieldGeometry(game.rules);
      const room = new SeatFilmRoom(3, '00ff00ff00ff00ff');
      // Every other play has a drawn path: only those are filed.
      const drawn = (n: number) => (n % 2 === 0 ? PATH : null);
      const n = room.file({ records: res.records, geometry, params: game.params, input, trajectory: drawn, teams: [3, 9] });
      expect(n).toBe(res.records.filter((r) => r.situation.playNumber % 2 === 0).length);
      expect(room.file({ records: res.records, geometry, params: game.params, input, trajectory: drawn })).toBe(0); // once per game
      expect(room.gameIds).toEqual([11]);

      const list = room.list('{}');
      expect(list.total).toBe(n);
      const id = list.rows[0]!.playId;
      const p = room.play(id);
      expect(p.record.trajectory.tickCount).toBe(3);
      expect(p.record.viewerSide).toBe(0);
      const text = JSON.stringify(p);
      expect(text).not.toMatch(/callValue|"truth"|"deltas"/);
      // The seat's own unit's coaching fields come from its calls; the other unit's are charted by the staff.
      const sources = Object.values(p.record.coaching.sources);
      expect(sources).toContain('call');
      expect(sources).toContain('staff');

      room.send('FilmTagPlay', { playId: id, tag: 'third_down_review' });
      expect(room.play(id).annotation.tags).toContain('third_down_review');
      expect(() => room.send('FilmTagPlay', { playId: 'nope', tag: 'x' })).toThrow(/no film of play/);
      expect(() => room.send('FilmTagPlay', null)).toThrow(/not an object/);
      expect(room.cutups().templates.length).toBeGreaterThan(0);
      expect(room.sheet(11, -5, 'decimal').sheet).toBeNull(); // nobody by that id played

      // The staff's Monday film work (N1.4.1, N1.3.2, N1.5.1): every club player on film has a position coach's
      // sheet, failed plays carry a responsibility line, and the correction list is built.
      const players = room.gradedPlayers(11);
      expect(players.length).toBeGreaterThan(11);
      for (const x of players) expect(x.grader).toBe('staff:0');
      const one = players[0]!;
      const sheet = room.sheet(11, one.personId, 'decimal').sheet!;
      expect(sheet.rows.length).toBe(one.snaps);
      expect(sheet.rows.length).toBeGreaterThan(0);
      const fixes = room.corrections(11);
      expect(fixes.shown.length).toBeGreaterThan(0);
      expect(room.filmGames()).toEqual([{ gameId: 11, opponentId: 9, plays: n }]);

      // The user's buttons change the room: a regrade takes the sheet over, a correction is accepted, a bust is put
      // on a player, a standard reel is built and sent to a meeting.
      const row = sheet.rows[0]!;
      room.send('FilmGradeSnap', { gameId: 11, personId: one.personId, playId: row.playId, assignment: row.assignment === 'right' ? 'wrong' : 'right', technique: row.technique, lostContest: row.lostContest, loaf: row.loaf, note: '' });
      expect(room.sheet(11, one.personId, 'decimal').sheet!.grader).toBe('user');
      const fix = fixes.shown[0]!;
      room.send('FilmSetCorrection', { gameId: 11, correctionId: fix.id, state: 'accepted' });
      expect([...room.corrections(11).shown, ...room.corrections(11).more].find((c) => c.id === fix.id)!.state).toBe('accepted');
      room.send('FilmAssignBust', { playId: id, personId: one.personId, cause: 'mental' });
      expect(room.play(id).responsibility).toMatchObject({ personId: one.personId, cause: 'mental', by: 'user' });
      const plays = room.makeReel('early_downs');
      expect(plays).toBeGreaterThan(0);
      const reel = room.cutups().cutups.find((c: { title: string }) => c.title === 'First and second down')!;
      expect(reel.playIds.length).toBe(plays);
      room.send('FilmSendCutUp', { id: reel.id, kind: 'room', to: 'meeting' });
      expect(room.cutups().cutups.find((c: { id: string }) => c.id === reel.id)!.audience).toEqual({ kind: 'room', id: 'meeting' });
      expect(room.makeReel('early_downs')).toBe(plays); // rebuilt, still sent
      expect(room.cutups().cutups.find((c: { id: string }) => c.id === reel.id)!.audience.kind).toBe('room');
    });

    it(`${ruleSetId}: the staff review is the same every time for the same game (J13)`, () => {
      const game = seasons.createRealGameCore(ruleSetId);
      const fixture = { gameId: 12, week: 2, phase: 'regular' as const, home: 3, away: 9, neutralSite: false, conferenceGame: false, dayIndex: null, kickoffMinute: null, postKey: null };
      const input = seasons.fixtureInput(game, fixture, '0a0b0c0d0e0f0102');
      const res = game.simulate(input);
      const geometry = field.fieldGeometry(game.rules);
      const run = () => {
        const room = new SeatFilmRoom(9, '0a0b0c0d0e0f0102');
        room.file({ records: res.records, geometry, params: game.params, input, trajectory: () => PATH, teams: [3, 9] });
        return JSON.stringify([room.corrections(12), room.gradedPlayers(12).map((x) => room.sheet(12, x.personId, 'decimal'))]);
      };
      expect(run()).toBe(run());
    });
  }
});
