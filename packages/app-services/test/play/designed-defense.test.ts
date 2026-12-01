// Defensive calls drawn in the defense designer are callable and played in games (Marlon, 2026-11-30, as PR 389 did
// for drawn plays): the call in the content's form, the tick engine's content port playing it as drawn against the
// snap's real formation (shipped calls unchanged), the desk's book, sheet, console and save, and a staff-run tick
// game that calls the drawn defense from the sheet.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { field } from '@gm/engine-core';
import { defenseDesigner as dd } from '@gm/football-content';
import { resolveRuleSet } from '@gm/rules-data';
import { NEUTRAL_ENVIRONMENT, type PlayCalls, type PlayInput } from '@gm/schema';
import { season as seasons } from '@gm/world';
import { FootballDesk, SeasonPlay, decodePart, encodePart, engineOf, replayGame, type CatalogueGame } from '../../src/play/index.ts';
import { designedDefenseDef, drawnFamily } from '../../src/play/designed-defense.ts';
import { defenseCall } from '../../src/coach-calling/build.ts';
import { defenseTags } from '../../src/coach-calling/content.ts';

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
const pro = resolveRuleSet('pro_2026');
const params = seasons.tickParamTable();
const call = (id: string) => dd.DESIGNER_CALLS.find((c) => c.id === id)!;

const callsOf = (playContentId: string, callContentId: string | null, coverageFamily = 'cover3'): PlayCalls => ({
  snapping: { unit: 'offense', playContentId, contentHash: null, kind: 'dropback_pass', personnelCode: '11', formationId: null, strength: null, motionId: null, protectionId: null, tags: [], runDirection: null, shotgun: true, tempo: 'huddle', players: [] },
  opposing: { unit: 'defense', callContentId, contentHash: null, packageId: null, frontId: null, coverageId: null, pressureId: null, coverageFamily, rushers: 4, boxCount: 6, players: [] },
} as unknown as PlayCalls);
const inputOf = (c: PlayCalls): PlayInput => ({
  calls: c, rules: pro, params, geometry: field.fieldGeometry(pro), environment: NEUTRAL_ENVIRONMENT,
  situation: { period: 1, attackDir: 1, ballX: 45, ballY: 26.65, offense: 0, down: 1, score: [0, 0], playNumber: 1 },
} as unknown as PlayInput);

describe('designed defensive call in the content form', () => {
  it('counts its rushers and box, keeps its family, and reads a second-level rusher as a blitz', () => {
    const zero = designedDefenseDef(call('dd_base_0_six'), 'ddesign:dd_base_0_six', 1, pro);
    expect(zero.id).toBe('ddesign:dd_base_0_six@v1');
    expect(zero.call.id).toBe(zero.id);
    expect(zero.rushers).toBe(6);
    expect(zero.coverageFamily).toBe('cover0');
    expect(zero.slots.map((s) => s.role).sort()).toEqual([...seasons.DEFENSE_ROLES].sort());
    expect(defenseTags(zero).blitz).toBe(true);
    const sky = designedDefenseDef(call('dd_over_3_sky'), 'ddesign:dd_over_3_sky', 1, pro);
    expect([sky.rushers, sky.coverageFamily]).toEqual([4, 'cover3']);
  });
  it('names the family from the drawing when the drawing turns zone into man', () => {
    const c = call('dd_over_3_sky');
    const allMan: dd.DefensiveCall = { ...c, slots: c.slots.map((s) => (s.job.kind === 'zone' && s.id !== 'FS' ? { ...s, job: { kind: 'man', target: 'back' } } : s)) };
    const res = dd.resolve({ ...allMan, checks: [] }, dd.LOOKS[0]!, { ballYd: 0, qbArm: 'right' }, dd.fieldGeometry(pro));
    expect(drawnFamily(res, 'cover3')).toBe('cover1');
  });
});

describe('content port with drawn defensive calls', () => {
  // Over 3 Sky with the Will redrawn to rush the weak B gap: a five-man zone pressure.
  const sky = call('dd_over_3_sky');
  const drawnCall: dd.DefensiveCall = { ...sky, id: 'ddesign:x@v1', slots: sky.slots.map((s) => (s.id === 'W' ? { ...s, job: { kind: 'rush', gap: 'B', side: 'weak' } } : s)) };
  const extraDefenses = (id: string) => (id === drawnCall.id ? drawnCall : undefined);

  it('plays the drawn call as drawn: the Will rushes, the rest keep their drawn jobs, man and zone from the drawing', () => {
    const port = seasons.createStarterContentPort({ extraDefenses });
    const D = port.setup(inputOf(callsOf('dropback_four_verticals', drawnCall.id)))!.presnap.defense.assignments;
    expect(D.map((a) => a.role)).toEqual([...seasons.DEFENSE_ROLES]);
    const by = (r: string) => D.find((a) => a.role === r)!;
    expect(by('WILL').behavior.type).toBe('blitz');
    expect(by('FS').behavior.type).toBe('deepZone');
    expect(['LDE', 'LDT', 'RDT', 'RDE'].map((r) => by(r).behavior.type)).toEqual(['passRush', 'passRush', 'passRush', 'passRush']);
    // Five rush: not a simulated pressure. Cover 3 corners play zone.
    const d = port.setup(inputOf(callsOf('dropback_four_verticals', drawnCall.id)))!.presnap.defense;
    expect(d.coverage).toBe('zone');
    expect(d.simulatedPressure).toBe(false);
    // The same snap gives the same objects (cached by the versioned call id).
    expect(port.setup(inputOf(callsOf('dropback_four_verticals', drawnCall.id)))!.presnap.defense.assignments[0]).toBe(D[0]);
  });
  it('a drawn man call matches each man defender to his receiver', () => {
    const zero = { ...call('dd_base_0_six'), id: 'ddesign:z@v1' };
    const port = seasons.createStarterContentPort({ extraDefenses: (id) => (id === zero.id ? zero : undefined) });
    const d = port.setup(inputOf(callsOf('dropback_four_verticals', zero.id, 'cover0')))!.presnap.defense;
    expect(d.coverage).toBe('man');
    expect(Object.keys(d.manMatch).length).toBeGreaterThanOrEqual(4);
    expect(d.assignments.filter((a) => a.behavior.type === 'blitz' || a.behavior.type === 'passRush').length).toBe(6);
  });
  it('leaves every shipped call exactly as it was', () => {
    const plain = seasons.createStarterContentPort();
    const withDrawn = seasons.createStarterContentPort({ extraDefenses });
    for (const [id, fam] of [[null, 'cover3'], ['cover1_base', 'cover1'], [null, 'cover2']] as const) {
      const a = plain.setup(inputOf(callsOf('dropback_four_verticals', id, fam)))!.presnap.defense;
      const b = withDrawn.setup(inputOf(callsOf('dropback_four_verticals', id, fam)))!.presnap.defense;
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    }
  });
});

describe('football desk with drawn defensive calls', () => {
  it('publishes a redrawn call to the book, the content book, the defensive sheet, the console and the save', () => {
    const desk = new FootballDesk({ teamId: 2, ruleSetId: 'pro_2026', level: 'pro' });
    desk.prepare('5');
    expect(desk.drawDefender('dd_over_3_sky', null, 'W', { kind: 'rush', at: [0, -3] }).ok).toBe(true);
    const r = desk.publishDefense('dd_over_3_sky');
    if (!('entry' in r)) throw new Error(r.refusal);
    expect(r.entry.id).toBe('ddesign:dd_over_3_sky');
    expect(desk.playbook.plays.get(r.entry.id)?.book).toBe('defense');
    expect(desk.designedDefense(r.entry.id)?.id).toBe('ddesign:dd_over_3_sky@v1');
    expect(desk.designedDefense('ddesign:dd_over_3_sky@v1')?.slots.find((s) => s.id === 'W')?.job.kind).toBe('rush');
    const def = desk.contentBook().defense.get(r.entry.id)!;
    expect(def.rushers).toBe(5);
    expect(defenseCall(def, () => []).callContentId).toBe('ddesign:dd_over_3_sky@v1');
    const v = desk.defenseDesigner({ callId: 'dd_over_3_sky', lookId: null, slot: null, family: 'insideZone' });
    expect([v.published, v.unpublished]).toEqual([1, false]);
    // On the defensive call sheet and the console.
    const box = desk.sheets().defense.boxes.find((b) => b.entries.length > 0)!;
    expect(desk.runGameplan('defense', { kind: 'add_entry', boxId: box.id, entry: desk.sheetEntry(r.entry.id) }).ok).toBe(true);
    const cfg = desk.consoleConfig('5', BINDINGS);
    const onConsole = cfg.sheets.defense!.boxes.flatMap((b) => b.entries).find((e) => e.call.unit === 'defense' && e.call.callContentId === 'ddesign:dd_over_3_sky@v1');
    expect(onConsole).toBeDefined();
    const inGame = desk.consoleEntry(r.entry.id, 'in_game/x', true, 'defense')!;
    expect(inGame.readiness).toBe('shaky');
    expect(inGame.call).toMatchObject({ unit: 'defense', callContentId: 'ddesign:dd_over_3_sky@v1', rushers: 5 });
    // Redrawn again: the board shows the change; republished, the engine gets version 2 and the book keeps one entry.
    desk.drawDefender('dd_over_3_sky', null, 'S', { kind: 'rush', at: [0, 4] });
    expect(desk.defenseDesigner({ callId: 'dd_over_3_sky', lookId: null, slot: null, family: 'insideZone' }).unpublished).toBe(true);
    const r2 = desk.publishDefense('dd_over_3_sky');
    expect('version' in r2 && r2.version).toBe(2);
    expect(desk.designedDefense('ddesign:dd_over_3_sky@v1')?.id).toBe('ddesign:dd_over_3_sky@v2');
    expect([...desk.playbook.plays.keys()].filter((k) => k === r.entry.id).length).toBe(1);
    // Kept in the career save.
    const again = new FootballDesk({ teamId: 2, ruleSetId: 'pro_2026', level: 'pro' });
    again.restore(desk.save());
    expect(again.designedDefense(r.entry.id)?.id).toBe('ddesign:dd_over_3_sky@v2');
    expect(again.contentBook().defense.get(r.entry.id)?.rushers).toBe(6);
    // A new head coach's book keeps the coach's drawn calls.
    again.adoptBook([...again.playbook.plays.keys()].filter((k) => !k.startsWith('ddesign:')).slice(0, 20));
    expect(again.playbook.plays.has(r.entry.id)).toBe(true);
  });
});

describe('a staff-run tick game calls the drawn defense from the sheet', () => {
  it('every defensive snap the sheet calls is the drawn call, and the tick engine plays it', () => {
    const sp = SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: 'club.mby' });
    expect(sp.resolverId).toBe('tick');
    sp.advanceToGame();
    const gameId = String(sp.nextSeatGame()!.context.fixture.gameId);
    const desk = new FootballDesk({ teamId: sp.seatTeamId, ruleSetId: 'pro_2026', level: 'pro' });
    desk.prepare(gameId);
    const r = desk.publishDefense('dd_base_0_six');
    if (!('entry' in r)) throw new Error(r.refusal);
    const drawn = desk.consoleEntry(r.entry.id, 'drawn', false, 'defense')!;
    const cfg = desk.consoleConfig(gameId, BINDINGS);
    const defense = cfg.sheets.defense!;
    const sheets = { ...cfg, sheets: { ...cfg.sheets, defense: { ...defense, boxes: defense.boxes.map((b) => ({ ...b, entries: [{ ...drawn, id: `${b.id}/drawn` }] })) } } };
    const looked = new Set<string>();
    sp.seatDefenses = (id) => { looked.add(id); return desk.designedDefense(id); };
    sp.seatConsole = () => sheets;
    sp.delegateGame();
    expect([...looked]).toEqual(['ddesign:dd_base_0_six@v1']);
    const rows = sp.film.teamRows(sp.seatTeamId).filter((x) => x.side === 'defense' && x.coverageFamily !== null);
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.filter((x) => x.coverageFamily === 'cover0').length / rows.length).toBeGreaterThan(0.9);
    // The game's film keeps the drawn call it ran, so the catalogue replays every snap to its record.
    const g = sp.takeFilmGames().find((x) => x.seat)!;
    expect(Object.keys(g.seat!.drawnDefense ?? {})).toEqual(['ddesign:dd_base_0_six@v1']);
    const entry: CatalogueGame = {
      gameId: g.fixture.gameId, seasonYear: g.season, week: g.fixture.week, ruleSetId: g.ruleSetId, resolverId: g.resolverId, engine: engineOf(g.resolverId),
      seedHex: g.seedHex, teamIds: [g.fixture.home, g.fixture.away], score: g.score, ...(g.teams ? { teams: g.teams } : {}), seat: g.seat!,
    };
    const back = decodePart(encodePart([entry]))[0]!;
    expect(back.seat!.drawnDefense).toEqual(g.seat!.drawnDefense);
    expect(replayGame(back).score).toEqual(g.score);
    // Without the drawn call the film cannot be shown as this game.
    expect(() => replayGame({ ...back, seat: { ...back.seat!, drawnDefense: undefined } as never })).toThrow();
  }, 600_000);
});
