// Plays drawn in the play designer go on the call sheet and are called in games (Marlon, 2026-11-26): the draft in
// the content's form, the tick engine's content port running it by id (shipped plays unchanged), the desk's content
// book and console, a play drawn during a game called from the console on the tick engine, and the test bench.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { field } from '@gm/engine-core';
import { full } from '@gm/football-content';
import { designer } from '@gm/football-lang';
import { resolveRuleSet } from '@gm/rules-data';
import { NEUTRAL_ENVIRONMENT, type PlayCalls, type PlayInput } from '@gm/schema';
import { season as seasons } from '@gm/world';
import { ALL_UNITS, FootballDesk, PlayDesignerDesk, SeasonPlay } from '../../src/play/index.ts';
import { designedPlayDef } from '../../src/play/designed-play.ts';
import { offenseCall } from '../../src/coach-calling/build.ts';
import type { GameCallingSession } from '../../src/commands/game-calling/index.ts';
import { resolve } from '../game-calling/fixtures.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const SEED = '3a5c7e9b1d2f4608';
const BINDINGS = [{ context: 'console', keys: ['Enter', 'Escape', 'Space'] }];

type Draft = designer.PlayDraft;
const pt = (depth: number, lateral: number, kind: 'through' | 'cut' | 'settle' = 'through'): designer.DrawnPoint => ({ at: [depth, lateral], kind, landmark: null });
const edit = (d: Draft, ...es: designer.PlayEdit[]): Draft => es.reduce((x, e) => designer.applyEdit(x, e), d);
function withFormation(d: Draft, id: string): Draft {
  const f = full.ALL_FORMATIONS.find((x) => x.id === id)!;
  return edit(d, { type: 'apply_formation', formation: { id: f.id, personnel: f.personnel, shotgun: f.shotgun, players: f.players.map((x) => ({ role: x.role, at: [x.px, x.py] as const, onLine: x.onLine })) } });
}
const at = (d: Draft, role: string) => d.slots.find((s) => s.role === role)!.at;

/** A drawn pass: five-man protection plus the back, two outs and two seams, the quarterback reading Z then X. */
function drawnPass(): Draft {
  let d = withFormation(designer.newDraft('d1', '11', 'user', '2026'), 'gun_2x2_11');
  d = edit(d, { type: 'set_kind', kind: 'dropback_pass' }, { type: 'set_qb', qb: { ...d.qb, dropSteps: 3, progression: [{ role: 'Z', eyesAtS: 1 }, { role: 'X', eyesAtS: 1.5 }] } });
  for (const r of ['LT', 'LG', 'C', 'RG', 'RT', 'R']) d = edit(d, { type: 'set_path', role: r, behavior: 'pass_block', path: [] });
  const [xz, zz] = [at(d, 'X'), at(d, 'Z')];
  d = edit(d,
    { type: 'set_path', role: 'X', behavior: 'route', path: [pt(6, xz[1]), pt(7, xz[1] - 4, 'cut')] },
    { type: 'set_path', role: 'Z', behavior: 'route', path: [pt(6, zz[1]), pt(7, zz[1] + 4, 'cut')] },
    { type: 'set_path', role: 'H', behavior: 'route', path: [pt(12, at(d, 'H')[1]), pt(25, at(d, 'H')[1])] },
    { type: 'set_path', role: 'Y', behavior: 'route', path: [pt(12, at(d, 'Y')[1]), pt(25, at(d, 'Y')[1])] },
  );
  return d;
}

/** A drawn run to the left from the I: the F back carries, R leads. */
function drawnRunLeft(): Draft {
  let d = withFormation(designer.newDraft('d2', '21', 'user', '2026'), 'uc_i_form_21');
  d = edit(d, { type: 'set_kind', kind: 'run' }, { type: 'set_run_direction', runDirection: 'left' });
  for (const r of ['LT', 'LG', 'C', 'RG', 'RT', 'Y']) d = edit(d, { type: 'set_path', role: r, behavior: 'run_block', path: [] });
  const f = at(d, 'F');
  d = edit(d, { type: 'set_path', role: 'F', behavior: 'carry', path: [pt(f[0] + 2, -2), pt(3, -3, 'cut')] }, { type: 'set_path', role: 'R', behavior: 'lead_block', path: [pt(0, -3)] });
  return d;
}

const pro = resolveRuleSet('pro_2026');
const params = seasons.tickParamTable();
function callsFor(playContentId: string | null, kind: string, runDirection: 'left' | 'right' | 'middle' | null = null): PlayCalls {
  return {
    snapping: { unit: 'offense', playContentId, contentHash: null, kind, personnelCode: '11', formationId: null, strength: null, motionId: null, protectionId: null, tags: [], runDirection, shotgun: true, tempo: 'huddle', players: [] },
    opposing: { unit: 'defense', callContentId: null, contentHash: null, packageId: null, frontId: null, coverageId: null, pressureId: null, coverageFamily: 'cover3', rushers: 4, boxCount: 7, players: [] },
  } as unknown as PlayCalls;
}
const inputOf = (calls: PlayCalls): PlayInput => ({
  calls, rules: pro, params, geometry: field.fieldGeometry(pro), environment: NEUTRAL_ENVIRONMENT,
  situation: { period: 1, attackDir: 1, ballX: 45, ballY: 26.65, offense: 0, down: 1, score: [0, 0] },
} as unknown as PlayInput);

describe('designed play in the content form', () => {
  it('maps the designer jobs to the engine, keeps the drawing and gives the quarterback his drop and reads', () => {
    const d = drawnPass();
    const def = designedPlayDef(d, 'design:d1', 1);
    expect(def.id).toBe('design:d1@v1');
    expect(def.kind).toBe('dropback_pass');
    const by = new Map(def.slots.map((s) => [s.role, s]));
    for (const r of ['LT', 'LG', 'C', 'RG', 'RT']) {
      expect(by.get(r)!.behavior).toBe('passSet');
      expect(by.get(r)!.rules!.length).toBeGreaterThan(0); // the content's plain rule: set until the throw
    }
    expect(by.get('R')!.params).toMatchObject({ type: 'back' });
    expect(by.get('X')!.behavior).toBe('route');
    expect(by.get('X')!.path!.map((p) => [p.px, p.py])).toEqual(d.slots.find((s) => s.role === 'X')!.assignment.path.map((p) => [p.at[0], p.at[1]]));
    expect(by.get('Q')!.behavior).toBe('quarterback');
    expect(by.get('Q')!.params).toMatchObject({ action: 'dropback', drop: 'threeStepFromGun' });
    expect(by.get('Q')!.keys).toEqual(['role:Z', 'role:X']);
    // The content's own protection rule reads the pass sets: five line plus the back is a six-man call.
    expect(full.protectionFor(def)?.keptIn.map((k) => k.role)).toEqual(['R']);
  });

  it('a run drawn to the left is stored drawn to the right and called left; the carrier takes the R slot', () => {
    const d = drawnRunLeft();
    const def = designedPlayDef(d, 'design:d2', 1);
    expect(def.runDirection).toBe('right');
    expect(def.calledRunDirection).toBe('left');
    const carrier = def.slots.find((s) => s.behavior === 'ballCarrier')!;
    expect(carrier.role).toBe('R');
    // Mirrored: the carrier's drawn spot and track run to the other side.
    const drawnF = d.slots.find((s) => s.role === 'F')!;
    expect(carrier.at[1]).toBe(-drawnF.at[1]);
    expect(carrier.path!.map((p) => p.py)).toEqual(drawnF.assignment.path.map((p) => -p.at[1]));
    expect(def.slots.find((s) => s.role === 'F')!.params).toMatchObject({ scheme: 'lead' });
    expect(def.slots.find((s) => s.role === 'Q')!.params).toMatchObject({ action: 'handoff', side: 'right' });
    expect(offenseCall(def, () => []).runDirection).toBe('left');
  });
});

describe('content port with drawn plays', () => {
  const def = designedPlayDef(drawnPass(), 'design:d1', 1);
  const extraPlays = (id: string) => (id === def.id ? def : undefined);
  it('runs a drawn play by its id, as drawn', () => {
    const port = seasons.createStarterContentPort({ extraPlays });
    const calls = callsFor(def.id, 'dropback_pass');
    expect(port.playIdOf(calls)).toBe(def.id);
    const s = port.setup(inputOf(calls))!;
    expect(s).not.toBeNull();
    const x = s.presnap.offense.assignments.find((a) => a.role === 'X')!;
    // Play frame: lateral positive to the offense's left (D-11), so the drawn lateral is negated once.
    expect(x.behavior.path.map((p) => [p.px, p.py])).toEqual(def.slots.find((sl) => sl.role === 'X')!.path!.map((p) => [p.px, p.py === 0 ? 0 : -p.py]));
    expect(s.qb?.reads.length).toBe(4);
    // Without the lookup the same id is unknown and the call gets the starter play of its kind, as before.
    expect(seasons.createStarterContentPort().playIdOf(calls)).toBe('dropback_four_verticals');
  });
  it('leaves every shipped play exactly as it was', () => {
    const plain = seasons.createStarterContentPort();
    const withDrawn = seasons.createStarterContentPort({ extraPlays });
    for (const p of full.FULL_PLAYS) {
      const calls = callsFor(p.id, p.kind, p.runDirection === 'middle' ? 'middle' : p.runDirection);
      expect(withDrawn.playIdOf(calls)).toBe(plain.playIdOf(calls));
      const a = plain.setup(inputOf(calls)), b = withDrawn.setup(inputOf(calls));
      expect(JSON.stringify(b?.presnap.offense.assignments)).toBe(JSON.stringify(a?.presnap.offense.assignments));
    }
  });
});

describe('football desk with drawn plays', () => {
  it('puts a published play in the content book, on the call sheet and on the console', () => {
    const desk = new FootballDesk({ teamId: 2, ruleSetId: 'pro_2026', level: 'pro' });
    desk.prepare('5');
    const entry = desk.addDesigned(drawnPass(), 1);
    expect(desk.designedPlay(entry.id)?.id).toBe('design:d1@v1');
    expect(desk.designedPlay('design:d1@v1')?.id).toBe('design:d1@v1');
    expect(desk.contentBook().plays.get(entry.id)?.kind).toBe('dropback_pass');
    const box = desk.sheets().offense.boxes.find((b) => b.entries.length > 0)!;
    const r = desk.runGameplan('offense', { kind: 'add_entry', boxId: box.id, entry: desk.sheetEntry(entry.id) });
    expect(r.ok).toBe(true);
    const cfg = desk.consoleConfig('5', BINDINGS);
    const onConsole = cfg.sheets.offense!.boxes.flatMap((b) => b.entries).find((e) => e.call.unit === 'offense' && e.call.playContentId === 'design:d1@v1');
    expect(onConsole).toBeDefined();
    const inGame = desk.consoleEntry(entry.id, 'in_game/x', true)!;
    expect(inGame.readiness).toBe('shaky');
    expect(inGame.call).toMatchObject({ playContentId: 'design:d1@v1', kind: 'dropback_pass' });
    // Republished: the book keeps one entry and the engine gets the new version.
    desk.addDesigned({ ...drawnPass(), version: 2 }, 2);
    expect(desk.designedPlay('design:d1@v1')?.id).toBe('design:d1@v2');
  });
});

/** Presses through the open game until the seat's offense is choosing a call (or the game ends). */
function toOwnOffense(session: GameCallingSession): boolean {
  for (let guard = 0; guard < 5000 && !session.final; guard++) {
    const s = session.driver.state;
    if (session.holding) { session.wait(6000); continue; }
    const p = session.pending;
    if (p?.late) { session.wait(1000); continue; }
    if (!p || !s.open) { session.settle(); continue; }
    if (s.step === 'prompt') { session.press(p.request.type === 'challenge' ? 'Digit1' : 'Enter'); continue; }
    if (s.step === 'fourth') { session.press('Digit2'); continue; }
    if (s.step !== 'select') { session.settle(); continue; }
    if (s.open.unit === 'offense') return true;
    const box = s.cfg.sheets[s.open.unit]!.boxes.find((b) => b.id === s.focus.boxId);
    if (!box?.entries.length) { session.settle(); continue; }
    session.press('Digit1');
    if (!session.driver.state.open) continue;
    session.press('Enter');
    session.settle();
  }
  return false;
}

describe('a play drawn during a game is called on the tick engine', () => {
  it('goes on the console shaky, is sent, and the engine runs the drawn play', () => {
    const sp = SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: 'club.mby' });
    expect(sp.resolverId).toBe('tick');
    sp.advanceToGame();
    const seat = sp.nextSeatGame()!;
    const desk = new FootballDesk({ teamId: sp.seatTeamId, ruleSetId: 'pro_2026', level: 'pro' });
    const looked: string[] = [];
    sp.seatPlays = (id) => { looked.push(id); return desk.designedPlay(id); };
    const gameId = String(seat.context.fixture.gameId);
    // The head coach calls every unit himself in this game (no staff caller, no watch pacing).
    const session = sp.openGame({ console: desk.consoleConfig(gameId, BINDINGS), resolve, keyIntervalMs: 250, startMs: 0, liveMs: () => 6000, keep: ALL_UNITS, watch: null });
    expect(sp.openSession).toBe(session);
    expect(toOwnOffense(session)).toBe(true);
    // Drawn on the sideline now: published, put on the console, selected.
    const entry = desk.addDesigned(drawnPass(), 1);
    const call = desk.consoleEntry(entry.id, `in_game/${entry.id}@v1`, true)!;
    expect(session.addCall('offense', call)).toBe(true);
    expect(session.driver.state.selected?.entryId).toBe(call.id);
    const before = session.events.filter((e) => e.type === 'play_resolved').length;
    session.press('Enter');
    for (let i = 0; i < 200 && session.events.filter((e) => e.type === 'play_resolved').length === before; i++) {
      session.wait(1000);
    }
    const rec = session.events.flatMap((e) => (e.type === 'play_resolved' ? [e.record] : []))[before]!;
    expect(rec.calls.snapping.unit === 'offense' && rec.calls.snapping.playContentId).toBe('design:d1@v1');
    expect(rec.truth.events.length).toBeGreaterThan(0);
    // The tick engine's content port asked for the drawn play by the id the console sent, and got it.
    expect(looked).toContain('design:d1@v1');
    expect(rec.truth.events.some((e) => e.type === 'pass_release' || e.type === 'pressure')).toBe(true);
  }, 300_000);
});

describe('test bench', () => {
  it('runs the draft on the tick engine against the chosen calls, and is off during a game', () => {
    const sp = SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: 'club.mby' });
    sp.advanceToGame();
    let inGame = false;
    const desk = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026', benchSetup: () => sp.benchSetup(), inGame: () => inGame });
    expect(desk.ports.runBench).toBeDefined();
    expect(desk.ports.benchDefenses!.length).toBe(full.FULL_DEFENSE.length);
    const form = { defenseIds: ['cover3_base', 'cover2_base'].filter((id) => full.FULL_DEFENSE.some((x) => x.id === id)), down: 1, distanceYd: 10, yardsToGoal: 70, hash: 'middle' as const, runs: 8, seed: 7, knowledge: 'fully_installed' as const };
    if (form.defenseIds.length === 0) form.defenseIds = [full.FULL_DEFENSE[0]!.id];
    const r = desk.runBench(drawnPass(), form, false);
    expect(r.refusedBecause).toBeNull();
    expect(r.runsDone).toBe(8);
    expect(r.overall!.runs).toBe(8);
    // The same seed gives the same runs.
    expect(desk.runBench(drawnPass(), form, false).overall).toEqual(r.overall);
    inGame = true;
    expect(desk.runBench(drawnPass(), form, true).refusedBecause).toBe('in_game');
    // No game coming for the seat: the bench says so.
    const none = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026', benchSetup: () => null });
    expect(none.runBench(drawnPass(), form, false).refusedBecause).toBe('no_game');
  }, 300_000);
});

describe('the staff call from the head coach\'s call sheet', () => {
  /** A console setup whose every offense box holds only the drawn play, and every defense box one Cover 1 call. */
  function drawnOnlySheets(desk: FootballDesk, gameId: string) {
    const entry = desk.addDesigned(drawnPass(), 1);
    const call = desk.consoleEntry(entry.id, 'drawn', false)!;
    const cfg = desk.consoleConfig(gameId, BINDINGS);
    const offense = cfg.sheets.offense!, defense = cfg.sheets.defense!;
    const cover1 = defense.boxes.flatMap((b) => b.entries).find((e) => e.call.unit === 'defense' && e.call.coverageFamily === 'cover1')!;
    return { ...cfg, sheets: { ...cfg.sheets,
      offense: { ...offense, boxes: offense.boxes.map((b) => ({ ...b, entries: [{ ...call, id: `${b.id}/drawn` }] })) },
      defense: { ...defense, boxes: defense.boxes.map((b) => ({ ...b, entries: [{ ...cover1, id: `${b.id}/c1` }] })) } } };
  }

  it('a staff-run game calls the sheet\'s plays, drawn plays included; without the sheet the chart calls', () => {
    const start = () => SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, resolver: 'reference', seatTeamKey: 'club.mby' });
    const sp = start();
    sp.advanceToGame();
    const gameId = String(sp.nextSeatGame()!.context.fixture.gameId);
    const desk = new FootballDesk({ teamId: sp.seatTeamId, ruleSetId: 'pro_2026', level: 'pro' });
    const cfg = drawnOnlySheets(desk, gameId);
    const families = new Set(cfg.sheets.defense!.boxes.flatMap((b) => b.entries.flatMap((e) => (e.call.unit === 'defense' ? [e.call.coverageFamily] : []))));
    sp.seatPlays = (id) => desk.designedPlay(id);
    sp.seatConsole = () => cfg;
    sp.delegateGame();
    const rows = sp.film.teamRows(sp.seatTeamId);
    const runPass = rows.filter((r) => r.side === 'offense' && r.concept !== null && !/kneel|spike/.test(r.concept ?? '') && !/kneel|spike/.test(r.playKind ?? ''));
    expect(runPass.length).toBeGreaterThan(20);
    // Every scrimmage snap the offense called came off the sheet: here, the drawn play.
    const drawn = runPass.filter((r) => r.concept === 'design:d1@v1').length;
    expect(drawn / runPass.length).toBeGreaterThan(0.9);
    // The defense called the sheet's calls: every coverage it played on a scrimmage snap is one the sheet holds.
    const def = rows.filter((r) => r.side === 'defense' && r.coverageFamily !== null);
    expect(def.length).toBeGreaterThan(20);
    expect([...families]).toEqual(['cover1']);
    expect(def.filter((r) => r.coverageFamily === 'cover1').length / def.length).toBeGreaterThan(0.9);

    const plain = start();
    plain.advanceToGame();
    plain.delegateGame();
    const plainRows = plain.film.teamRows(plain.seatTeamId);
    expect(plainRows.some((r) => r.concept === 'design:d1@v1')).toBe(false);
    const plainDef = plainRows.filter((r) => r.side === 'defense' && r.coverageFamily !== null);
    expect(plainDef.filter((r) => r.coverageFamily === 'cover1').length / plainDef.length).toBeLessThan(0.9);
  }, 300_000);
});
