// The career save keeps the season: a restored season continues from its week and results, and every step
// the career takes hands the host the season's save to write.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { play } from '@gm/app-services';
import { startCareerSeason, type CareerDeskSave, type footballSources } from '../../src/app-root/index.ts';
import { resolverFor } from '../../src/app-root/ConsoleHost.tsx';
import { DEFAULT_KEYMAP } from '../../src/shell/keymap.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const SEED = '3a5c7e9b1d2f4608';

describe('the career save keeps the season', () => {
  it('restores the week and results, and saves after every step', () => {
    const key = CONTENT.proLeague.league.clubs[0].id as string;
    // The reference resolver keeps the weeks fast; the saved options carry it into the restored season.
    const sp = play.SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: key, resolver: 'reference' });
    sp.advanceToGame();
    sp.delegateGame();
    const saved = JSON.parse(JSON.stringify(sp.save())) as play.SeasonPlaySave;

    const writes: play.SeasonPlaySave[] = [];
    const host = { consoleConfig: () => { throw new Error('no console in this test'); }, resolve: resolverFor(DEFAULT_KEYMAP.bindings), onSeasonChange: (s: play.SeasonPlaySave) => writes.push(s) };
    const port = startCareerSeason(CONTENT, { level: 'pro', ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seat: { key }, restore: saved }, host);
    const t = port.today();
    expect(t.record.w + t.record.l + t.record.t).toBe(1);
    expect(t.stageLabel).toBe(`Week ${sp.state.week}`);

    port.delegateGame();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.state.week).toBeGreaterThan(saved.state.week);
    expect(writes[0]!.seatOutcomes.length).toBe(saved.seatOutcomes.length + 1);
    const back = port.today().record;
    expect(back.w + back.l + back.t).toBe(2);
  }, 300_000);

  it('with a week pool, saves once the pooled step settles and hands its promise on (the root clears its progress line then)', async () => {
    const key = CONTENT.proLeague.league.clubs[0].id as string;
    const writes: play.SeasonPlaySave[] = [];
    const host = { consoleConfig: () => { throw new Error('no console in this test'); }, resolve: resolverFor(DEFAULT_KEYMAP.bindings), onSeasonChange: (s: play.SeasonPlaySave) => writes.push(s), pool: play.inlinePool() };
    // The reference resolver keeps the week fast; a fresh season saved and restored carries it.
    const fresh = JSON.parse(JSON.stringify(play.SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: key, resolver: 'reference' }).save())) as play.SeasonPlaySave;
    const port = startCareerSeason(CONTENT, { level: 'pro', ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seat: { key }, restore: fresh }, host);
    const r = port.delegateGame();
    expect(r).toBeInstanceOf(Promise);
    expect(writes).toHaveLength(0);
    await r;
    expect(writes).toHaveLength(1);
    expect(writes[0]!.seatOutcomes.length).toBe(1);
    const t = port.today().record;
    expect(t.w + t.l + t.t).toBe(1);
  }, 300_000);

  it('a calendar step saves when it moves the world to a new week, and a step inside the week does not', async () => {
    const key = CONTENT.proLeague.league.clubs[0].id as string;
    const writes: play.SeasonPlaySave[] = [];
    const host = { consoleConfig: () => { throw new Error('no console in this test'); }, resolve: resolverFor(DEFAULT_KEYMAP.bindings), onSeasonChange: (s: play.SeasonPlaySave) => writes.push(s), pool: play.inlinePool() };
    const fresh = JSON.parse(JSON.stringify(play.SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: key, resolver: 'reference' }).save())) as play.SeasonPlaySave;
    const port = startCareerSeason(CONTENT, { level: 'pro', ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seat: { key }, restore: fresh }, host);
    const r = port.advance!('end_of_day');
    expect(r).toBeInstanceOf(Promise);
    expect(writes).toHaveLength(0);
    await r;
    expect(writes).toHaveLength(1);
    expect(port.advance!('end_of_day')).toBeUndefined();
    expect(writes).toHaveLength(1);
  }, 300_000);

  it('keeps the call sheet edits: a desk edit is handed to the host, and a loaded career opens with it', () => {
    const key = CONTENT.proLeague.league.clubs[0].id as string;
    const desks: CareerDeskSave[] = [];
    const host = { resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings, onDeskChange: (d: CareerDeskSave) => desks.push(d) };
    const start = { level: 'pro' as const, ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seat: { key } };
    const port = startCareerSeason(CONTENT, start, host);
    port.today();
    const OPTS = { situation: null, paper: 'letter' as const, keyHints: true };
    const src = port.sources!() as ReturnType<typeof footballSources>;
    const sheet = src.gameplan.view('offense', OPTS)!.sheet;
    const box = sheet.boxes.find((b) => b.entries.length > 1)!;
    const gone = box.entries[0]!.id;
    src.gameplan.dispatch('offense', { kind: 'remove_entry', boxId: box.id, entryId: gone });
    expect(desks.length).toBeGreaterThan(0);
    const saved = JSON.parse(JSON.stringify(desks.at(-1))) as CareerDeskSave;

    const back = startCareerSeason(CONTENT, { ...start, restoreDesk: saved }, { resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings });
    back.today();
    const backSheet = (back.sources!() as ReturnType<typeof footballSources>).gameplan.view('offense', OPTS)!.sheet;
    expect(backSheet.boxes.find((b) => b.id === box.id)!.entries.some((e) => e.id === gone)).toBe(false);
    expect(backSheet).toEqual(src.gameplan.view('offense', OPTS)!.sheet);
  }, 300_000);
  it('keeps the play being drawn: an unpublished draft edit is handed to the host, and a loaded career reopens it', () => {
    const key = CONTENT.proLeague.league.clubs[0].id as string;
    const desks: CareerDeskSave[] = [];
    const host = { resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings, onDeskChange: (d: CareerDeskSave) => desks.push(d) };
    const start = { level: 'pro' as const, ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seat: { key } };
    const port = startCareerSeason(CONTENT, start, host);
    port.today();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const designer = (port.sources!() as any).playDesigner as { view: () => any; send: (p: unknown, cmd: unknown) => void };
    designer.send(null, { type: 'select', role: designer.view().roles?.[0] ?? null });
    expect(desks).toHaveLength(0); // a selection is not saved
    designer.send(null, { type: 'notes', text: 'sail vs cover 3' });
    expect(desks.length).toBeGreaterThan(0);
    const usedH = 0; // no design hours charged yet (the bench cannot run a blank draft)
    const saved = JSON.parse(JSON.stringify(desks.at(-1))) as CareerDeskSave;
    expect(saved.designer.draft).toBeDefined();
    expect(saved.designer.hours).toEqual({ week: '2026:regular:1', usedH });

    const back = startCareerSeason(CONTENT, { ...start, restoreDesk: saved }, { resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings });
    back.today();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const view = (back.sources!() as any).playDesigner.view();
    expect(view.notes).toBe('sail vs cover 3');
    expect(view.hours.usedThisWeekH).toBe(usedH);
    // The same picture; only the undo list starts empty, as any editor reopened.
    const before = designer.view();
    expect({ ...view, editor: { ...view.editor, canUndo: true } }).toEqual(before);
    expect(view.editor.canUndo).toBe(false);
  }, 300_000);
  it('the bench refuses a blank draft with the engine\'s reason instead of failing, and charges no hours', () => {
    const key = CONTENT.proLeague.league.clubs[0].id as string;
    const port = startCareerSeason(CONTENT, { level: 'pro', ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seat: { key } }, { resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings });
    port.today();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const designer = (port.sources!() as any).playDesigner as { view: () => any; send: (p: unknown, cmd: unknown) => void };
    designer.send(null, { type: 'bench_form', patch: { runs: 2, defenseIds: [designer.view().bench.defenses[0].id] } });
    expect(() => designer.send(null, { type: 'bench_run' })).not.toThrow();
    const r = designer.view().bench.report;
    expect(r.refusedBecause).toBe('cannot_run');
    expect(r.problems).toContain('a pass needs at least one read');
    expect(r.runsDone).toBe(0);
    expect(designer.view().hours.usedThisWeekH).toBe(0);
  }, 300_000);
});
