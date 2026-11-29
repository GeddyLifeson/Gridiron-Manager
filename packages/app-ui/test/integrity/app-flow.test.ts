// Career integrity, app side (thread "Check that screens and gameplay flow together", 2026-11-29): what the shipped
// career root (`startCareerSeason`, the port CareerRoot and every screen source run on) does with the screens'
// actions. A call sheet edited through the gameplan screen's source must change how the staff call the seat's game;
// results must reach the Today standings; the desk must survive a save; the team screens must be fed; and the career
// must reach the world's week and the offseason. The service side is app-services/test/integrity/career-flow.test.ts.
// Known breaks are asserted as breaks (EXPECTED); a probe fails loudly when a fix makes it pass. Flow map:
// test-results/integrity/app-flow.md; write-up /mnt/project-files/plans/career-flow-integrity-2026-11-29.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { afterAll, describe, it, expect } from 'vitest';
import { play } from '@gm/app-services';
import { startCareerSeason, type CareerDeskSave, type CareerPort } from '../../src/app-root/index.ts';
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

type Status = 'pass' | 'break';
const SCREENS = 'fix thread: feed the unrouted team screens (audit item 7)';
const NO_THREAD = 'PR 432 (run the full career year in the app); this probe starts a quick-start port with no world, so point it at the career-year port once 432 lands';
/** Expected status of every probe; a break names who owns its fix. Flip a row to pass when the fix lands. */
const EXPECTED: Readonly<Record<string, { status: Status; owner?: string }>> = {
  'app.call-sheet': { status: 'pass' },
  'app.standings': { status: 'pass' },
  'app.desk-save': { status: 'pass' },
  'app.screen.depthChart': { status: 'break', owner: `${SCREENS}; also nothing calls SeasonPlay.setDepthChart` },
  'app.screen.practice': { status: 'break', owner: `${SCREENS}; the app runs no PracticeDesk at all (${NO_THREAD})` },
  'app.screen.rosterMoves': { status: 'break', owner: SCREENS },
  'app.screen.draftRoom': { status: 'break', owner: SCREENS },
  'app.screen.freeAgency': { status: 'break', owner: SCREENS },
  'app.screen.recruiting': { status: 'break', owner: SCREENS },
  'app.screen.playerDesigner': { status: 'break', owner: SCREENS },
  'app.screen.playDesigner': { status: 'pass' },
  'app.screen.gameplan': { status: 'pass' },
  'app.world-save': { status: 'break', owner: NO_THREAD },
  'app.offseason': { status: 'break', owner: NO_THREAD },
};

const rows: { id: string; from: string; to: string; status: Status; detail: string }[] = [];
afterAll(() => {
  const dir = join(ROOT, 'test-results', 'integrity');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'app-flow.json'), JSON.stringify(rows.map((r) => ({ ...r, owner: EXPECTED[r.id]?.owner ?? null })), null, 2));
  const md = ['# app-flow', '', '| Flow | From | To | Status | Measured | Owner |', '|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.from} | ${r.to} | ${r.status.toUpperCase()} | ${r.detail.replace(/\|/g, '/')} | ${EXPECTED[r.id]?.owner ?? ''} |`)];
  writeFileSync(join(dir, 'app-flow.md'), `${md.join('\n')}\n`);
});
function probe(id: string, from: string, to: string, ok: boolean, detail: string): void {
  const status: Status = ok ? 'pass' : 'break';
  rows.push({ id, from, to, status, detail });
  const want = EXPECTED[id];
  const msg = !want ? `flow ${id} has no EXPECTED row (measured ${status}: ${detail})`
    : want.status === status ? null
      : status === 'pass' ? `flow ${id} now passes (${detail}): set its EXPECTED row to pass and update the flow map` : `flow ${id} broke (${detail})`;
  expect(msg, msg ?? '').toBeNull();
}

const KEY = CONTENT.proLeague.league.clubs[0].id as string;
/** Week 1 of a pro season on the reference resolver, saved, so each port below starts from the same point. */
const START: play.SeasonPlaySave = (() => {
  const sp = play.SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: KEY, resolver: 'reference' });
  sp.advanceToGame();
  return JSON.parse(JSON.stringify(sp.save())) as play.SeasonPlaySave;
})();

interface Started { port: CareerPort; seasons: play.SeasonPlaySave[]; desks: CareerDeskSave[] }
function startPort(restoreDesk?: CareerDeskSave): Started {
  const seasons: play.SeasonPlaySave[] = [], desks: CareerDeskSave[] = [];
  const port = startCareerSeason(CONTENT, { level: 'pro', ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seat: { key: KEY }, restore: START, ...(restoreDesk ? { restoreDesk } : {}) },
    { resolve: resolverFor(DEFAULT_KEYMAP.bindings), onSeasonChange: (s) => seasons.push(JSON.parse(JSON.stringify(s)) as play.SeasonPlaySave), onDeskChange: (d) => desks.push(JSON.parse(JSON.stringify(d)) as CareerDeskSave) });
  port.today(); // the office opens: the desk prepares the coming game's sheets
  return { port, seasons, desks };
}
const OPTS = { situation: null, paper: 'letter' as const, keyHints: false };

describe('career integrity: the shipped career root', () => {
  it('a call sheet edited on the gameplan screen changes how the staff call the seat game', () => {
    const a = startPort(), b = startPort();
    const gp = a.port.sources!().gameplan!;
    // Cut the offense sheet to the first call of each box, through the screen's own intents.
    let removed = 0;
    for (const box of gp.view('offense', OPTS)!.sheet.boxes) for (const e of box.entries.slice(1)) { gp.dispatch('offense', { kind: 'remove_entry', boxId: box.id, entryId: e.id }); removed++; }
    a.port.delegateGame(); b.port.delegateGame();
    const oa = a.seasons.at(-1)!.seatOutcomes[0]!.outcome, ob = b.seasons.at(-1)!.seatOutcomes[0]!.outcome;
    probe('app.call-sheet', 'gameplan screen (call sheet edit)', 'plays the staff call in the seat game', JSON.stringify(oa) !== JSON.stringify(ob),
      `${removed} calls cut; outcome with cut sheet ${oa.points.join('-')} vs staff sheet ${ob.points.join('-')}${JSON.stringify(oa) === JSON.stringify(ob) ? ' (identical game)' : ''}`);

    // The result reaches the office's standings.
    const t = a.port.today();
    const seatRow = t.standings.find((r) => r.seat);
    probe('app.standings', 'seat game result', 'Today record and standings', !!seatRow && seatRow.w + seatRow.l + seatRow.t === 1 && t.record.w + t.record.l + t.record.t === 1,
      `record ${t.record.w}-${t.record.l}-${t.record.t}, standings row ${seatRow ? `${seatRow.w}-${seatRow.l}-${seatRow.t}` : 'missing'}`);

    // The desk the user edited is in the career save and comes back on load.
    const desk = a.desks.at(-1);
    const back = desk ? startPort(desk) : null;
    const sizes = (p: CareerPort) => p.sources!().gameplan!.view('offense', OPTS)!.sheet.boxes.map((x) => x.entries.length).join(',');
    probe('app.desk-save', 'call sheet and playbook edits', 'career save (desk) and load', !!back && a.desks.length > 0,
      desk ? `${a.desks.length} desk save(s) written; reloaded desk boxes ${back ? sizes(back.port) : '-'}` : 'no desk save written');

    // What the season save the app writes holds: the season only, or the live world too.
    const save = a.seasons.at(-1)! as unknown as Record<string, unknown>;
    probe('app.world-save', 'every career step', 'career save holds the live world', 'world' in save,
      `season save keys: ${Object.keys(save).join(', ')}; on load App rebuilds the world from its start recipe`);
  }, 300_000);

  it('the team and football screens are fed, and the career reaches the offseason', () => {
    const { port } = startPort();
    const fed = { ...(port.routeSources?.(() => {}) ?? {}), ...(port.sources?.() ?? {}) } as Record<string, unknown>;
    for (const key of ['depthChart', 'practice', 'rosterMoves', 'draftRoom', 'freeAgency', 'recruiting', 'playerDesigner', 'playDesigner', 'gameplan']) {
      probe(`app.screen.${key}`, `${key} screen`, 'a live source in the career root', fed[key] !== undefined, fed[key] !== undefined ? 'fed' : 'no source: the screen shows its placeholder');
    }
    const p = port as unknown as Record<string, unknown>;
    const next = ['runOffseason', 'nextSeason', 'offseason', 'advanceSeason'].filter((k) => typeof p[k] === 'function');
    probe('app.offseason', 'season over', 'offseason (draft, free agency, development) and next season', next.length > 0,
      next.length ? `port has ${next.join(', ')}` : `port methods: ${Object.keys(p).filter((k) => typeof p[k] === 'function').join(', ')}; none runs an offseason`);
  });
});
