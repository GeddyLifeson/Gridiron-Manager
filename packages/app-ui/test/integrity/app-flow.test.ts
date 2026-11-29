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
import * as career from '@gm/career';
import { generation, loop, season, turnover } from '@gm/world';
import { newgame, play } from '@gm/app-services';
import { coachSources } from '../../src/app-root/sources/index.ts';
import type { ScreenProps } from '../../src/shell/index.ts';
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
/** Expected status of every probe; a break names who owns its fix. Flip a row to pass when the fix lands. */
const EXPECTED: Readonly<Record<string, { status: Status; owner?: string }>> = {
  'app.call-sheet': { status: 'pass' },
  'app.standings': { status: 'pass' },
  'app.desk-save': { status: 'pass' },
  'app.screen.depthChart': { status: 'break', owner: `${SCREENS}; also nothing calls SeasonPlay.setDepthChart` },
  'app.screen.practice': { status: 'break', owner: `${SCREENS}; the career year's PracticeDesk is on SeatWorld.year (PR 432), not yet a route source` },
  'app.screen.rosterMoves': { status: 'break', owner: SCREENS },
  'app.screen.draftRoom': { status: 'break', owner: SCREENS },
  'app.screen.freeAgency': { status: 'break', owner: SCREENS },
  'app.screen.recruiting': { status: 'break', owner: SCREENS },
  'app.screen.playerDesigner': { status: 'break', owner: SCREENS },
  'app.screen.playDesigner': { status: 'pass' },
  'app.screen.gameplan': { status: 'pass' },
  'app.world-save': { status: 'pass' },
  'app.offseason': { status: 'pass' },
  'app.user-in-world': { status: 'pass' },
  'app.screen.coach': { status: 'pass' },
  'app.first-job.chairs': { status: 'pass' },
  'app.first-job.named-head': { status: 'break', owner: 'coach creation: in a short (8-season) history a mentor the start auto-adds gets 0 seats (mentor_seasons_out_of_range), so the 18-season head coach preset is refused; measure on a long history' },
  'app.first-job.named-coordinator': { status: 'pass' },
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
  }, 300_000);

  it('the team and football screens are fed, and the career reaches the offseason', () => {
    const { port } = startPort();
    const fed = { ...(port.routeSources?.(() => {}) ?? {}), ...(port.sources?.() ?? {}) } as Record<string, unknown>;
    for (const key of ['depthChart', 'practice', 'rosterMoves', 'draftRoom', 'freeAgency', 'recruiting', 'playerDesigner', 'playDesigner', 'gameplan']) {
      probe(`app.screen.${key}`, `${key} screen`, 'a live source in the career root', fed[key] !== undefined, fed[key] !== undefined ? 'fed' : 'no source: the screen shows its placeholder');
    }
  });

  // A career from the new game runs on the career year (App.tsx openYear): the port is built with the year, every
  // step hands the host the step (App writes the whole year with saveCareerYear), and the office runs the offseason.
  it('a career on the live world saves the world each step and reaches the offseason and the next season', async () => {
    const app = newgame.appWorldContent();
    const setup = generation.createSetup({ seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, ...newgame.worldLogInput() });
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    // TEST DOUBLE for the world's own games (not a result model): home wins by a point.
    const y = play.CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 }), resolver: 'reference' });
    let steps = 0;
    const port = startCareerSeason(CONTENT, {
      level: y.level, ruleSetId: y.ruleSetId, seasonYear: y.season.options.seasonYear, seedHex: y.season.options.seedHex,
      seat: { world: y.world, teamId: y.seatTeamId }, live: { world: y.world, userPersonId: null }, year: y,
    }, { resolve: resolverFor(DEFAULT_KEYMAP.bindings), onSeasonChange: () => { steps += 1; }, onOffseason: () => { y.runOffseason(); } });
    await port.advanceToGameDay();
    await port.delegateGame();
    const saved = port.seatWorld?.()?.year?.save() as unknown as Record<string, unknown> | undefined;
    probe('app.world-save', 'every career step', 'career save holds the live world', steps > 0 && !!saved && 'world' in saved,
      `${steps} step(s) handed to the host; the year's save keys: ${saved ? Object.keys(saved).join(', ') : 'none'}`);
    while (y.delegateWeek()) { /* the staff runs the season */ }
    const year = world.date.seasonYear;
    await port.offseason?.();
    probe('app.offseason', 'season over', 'offseason (draft, free agency, development) and next season', world.date.seasonYear === year + 1 && y.season.options.seasonYear === year + 1,
      `world season ${year} -> ${world.date.seasonYear}; next season ${y.season.options.seasonYear}`);
  }, 900_000);

  // The new game's own start (newgame startCareer, the call App.tsx makes): the created coach must be a person in the
  // world (world.userPersonId), or every Coach hub screen and the hiring rooms stay unmounted ("package has not been
  // merged yet") and the staff desk, job security and applications see no user. A trimmed world (4 clubs, 4 schools)
  // keeps the real history engine to seconds.
  it('a new career puts the coach in the world: the Coach screens mount, and a named first job seats him', () => {
    const app = newgame.appWorldContent();
    const c = app.content;
    const clubs = c.pro.league.clubs.slice(0, 4), clubIds = new Set(clubs.map((x) => x.id));
    const conf = c.college.conferences[0]!, schoolIds = new Set(conf.memberIds.slice(0, 4));
    const trimmed: newgame.AppWorldContent = { ...app, content: { ...c,
      pro: { league: { ...c.pro.league, clubs }, stadiums: c.pro.stadiums.filter((x) => clubIds.has(x.clubId)), rivalries: c.pro.rivalries.filter((r) => clubIds.has(r.a) && clubIds.has(r.b)) },
      college: { ...c.college, conferences: [{ ...conf, memberIds: [...schoolIds] }], independents: [], schools: c.college.schools.filter((x) => schoolIds.has(x.id)), rivalries: c.college.rivalries.filter((r) => schoolIds.has(r.a) && schoolIds.has(r.b)) },
      collegeLevelsBySize: { full: ['college_top'], standard: ['college_top'], small: ['college_top'] } } };
    const choice: newgame.WorldChoice = { seedHex: '00000000000a11ce', size: 'small', historySeasons: 2, careerStartYear: 2026 };
    const draft = (historySeasons = 2) => newgame.runDraft({ ...choice, historySeasons }, 0, { binding: { content: trimmed, games: season.historyGamePort({ resolver: 'reference' }) } });

    // An origin start (no team named): he is in the world, unhired, with first-job chairs held for him.
    const origin = { ...career.coach.choicesFromOrigin('college_player_staying_on', 'college', 7), name: { first: 'Pat', last: 'Doe' } };
    const a = newgame.startCareer(draft(), origin, 'flow-origin');
    if (!a.ok) throw new Error(`origin start refused: ${JSON.stringify(a)}`);
    const me = a.start.coach.personId;
    probe('app.user-in-world', 'new game: coach created', 'world.userPersonId (a person in the career world)', a.world.userPersonId === me && a.world.people.get(me)?.origin === 'user',
      `userPersonId ${a.world.userPersonId}, coach ${me}, record origin ${a.world.people.get(me)?.origin ?? 'missing'}`);
    const held = turnover.userJobsOf(a.world).held;
    probe('app.first-job.chairs', 'origin start (no team named)', 'first-job chairs held for his application', held.length > 0 && ![...a.world.jobs.values()].some((j) => j.holderPersonId === me),
      `${held.length} chair(s) held; holds a job: ${[...a.world.jobs.values()].some((j) => j.holderPersonId === me)}`);
    const src = coachSources({ world: a.world } as unknown as Parameters<typeof coachSources>[0]);
    const P = {} as ScreenProps;
    let views = 'not mounted';
    if (src.career) {
      const v = [src.career.career(P), src.career.jobMarket(P), src.career.contract(P), src.career.record(P), src.career.finance(P), src.career.life(P)];
      views = `${Object.keys(src).sort().join(', ')}; ${v.filter((x) => x !== null && x !== undefined).length} of 6 coach views drawn`;
    }
    probe('app.screen.coach', 'world with its user', 'Coach hub screens (career, job market, contract, record, money, life)', !!src.career && views.includes('6 of 6'), views);

    // A named first job (E1.6.2): a head coach or coordinator start at a chosen team seats him in that chair now.
    const preset = (id: string) => career.coach.PRESETS.find((x) => x.id === id)!;
    const named = (presetId: string, level: 'pro' | 'college', want: (j: { positionId: string; side: string; callsPlays: boolean }) => boolean, id: string) => {
      const d = draft(8); // a longer past: a head coach or coordinator start writes 12+ seasons of coaching with mentors
      const team = d.built.world.teams.find((t) => turnover.levelOfTeam(d.built.world, t.id) === level)!.id;
      const before = [...d.built.world.jobs.values()].find((j) => j.teamId === team && want(j))?.holderPersonId ?? null;
      // The trimmed two-season world is thin for a long written career: take the first creation seed it validates.
      const pick = (seed: number) => ({ ...career.coach.choicesFromPreset(preset(presetId), seed, team, false), name: { first: 'Lee', last: 'Roe' } });
      let seed = 11;
      while (seed < 60 && newgame.validateCoach(d, pick(seed)).problems.length > 0) seed++;
      const r = newgame.startCareer(d, pick(seed), `flow-${id}`);
      if (!r.ok) { probe(`app.first-job.${id}`, `${presetId} start at a chosen team`, 'seated in that chair', false, `start refused: ${JSON.stringify(r).slice(0, 200)}`); return; }
      const u = r.start.coach.personId;
      const mine = [...r.world.jobs.values()].filter((j) => j.holderPersonId === u);
      const ok = r.world.userPersonId === u && mine.length === 1 && mine[0]!.teamId === team && want(mine[0]!) && r.start.seatTeamId === team && (r.start.firstJobChairs ?? []).length === 0;
      const left = before !== null && before !== u ? ` (${before} left for the coach pool: ${(r.world.pools.get(generation.COACH_POOL) ?? []).includes(before)})` : '';
      probe(`app.first-job.${id}`, `${presetId} start at a chosen team`, 'seated in that chair', ok,
        `holds ${mine.map((j) => `${j.positionId}@${j.teamId}${j.callsPlays ? ' calls plays' : ''}`).join(', ') || 'nothing'}; seat team ${r.start.seatTeamId}${left}`);
    };
    named('small_college_climber', 'college', (j) => j.positionId === 'pos:head_coach', 'named-head');
    named('young_offensive_play_caller', 'pro', (j) => j.positionId !== 'pos:head_coach' && j.side === 'offense', 'named-coordinator');
  }, 600_000);
});
