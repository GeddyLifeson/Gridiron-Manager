// The boss's book gate on career game days (play/book-gate.ts over world turnover/user-book.ts): the console's
// learned set at kickoff, and a real game week's meetings, practice and film teaching the book.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import type { PersonRecord } from '@gm/schema';
import { full, type gameplan as gp } from '@gm/football-content';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { FootballDesk, SeasonPlay, bossBookOf, gatedConsole, learnFromWeek, learnedOf, weekBookLearning } from '../../src/play/index.ts';
import { playbook as pb } from '@gm/football-content';
import { SeatWeekLoop } from '../../src/week-loop/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { buildConsoleView } from '../../src/read-models/game-calling/index.ts';
import { initialConsole, openRequest, type ConsoleConfig } from '../../src/commands/game-calling/index.ts';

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

/** A world with the user seated in the first first-job chair (a position coach under a play caller). */
function seatedWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000b00c0001', size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2025,
  });
  const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
  const model = [...world.people.values()][0]!;
  const id = Math.max(...world.people.keys()) + 1;
  const { playing: _p, coaching: _c, scouting: _s, ...rest } = model;
  generation.placeUser(world, {
    ...rest, id, origin: 'user', provenance: null, externalRef: null, roles: ['coach'],
    name: { first: 'Book', last: 'Gate', suffix: null, nickname: null },
    traitBlock: { facets: {}, values: {}, goals: [], schemaVersion: 1, source: 'user' },
  } as PersonRecord, []);
  world.nextIds['person'] = Math.max(world.nextIds['person'] ?? 0, id + 1);
  const chair = turnover.firstJobChairs(world)[0]!;
  world.jobs.set(chair.id, { ...chair, holderPersonId: id });
  return world;
}

const sheet = (unit: 'offense' | 'defense', boxes: { id: string; plays: string[] }[]): gp.Sheet =>
  ({ boxes: boxes.map((b) => ({ id: b.id, entries: b.plays.map((p, i) => ({ id: `${b.id}.${i}`, call: { playId: p, tags: [] } })) })), wristband: [], unit } as unknown as gp.Sheet);

describe("boss's book gate on game days", () => {
  it('weekBookLearning: a taught box is installed, each practice day and walkthrough is a session, film last', () => {
    const sheets = { offense: sheet('offense', [{ id: 'a', plays: ['p2', 'p1'] }, { id: 'b', plays: ['p3'] }]), defense: sheet('defense', [{ id: 'c', plays: ['d1'] }]) };
    const lessons = weekBookLearning(sheets, {
      items: [
        { id: 'offense:a', meeting: true, walkthrough: true, practiceReps: 2 },
        { id: 'offense:b', meeting: 'mentioned', walkthrough: false, practiceReps: 1 },
        { id: 'defense:c', meeting: false, walkthrough: false, practiceReps: 0 },
      ],
    }, true);
    expect(lessons).toEqual([
      { way: 'install', ids: ['p1', 'p2'] },
      { way: 'practice', ids: ['p1', 'p2', 'p3'] },
      { way: 'practice', ids: ['p1', 'p2'] },
      { way: 'practice', ids: ['p1', 'p2'] },
      { way: 'film', ids: [] },
    ]);
    expect(weekBookLearning(sheets, { items: [] }, false)).toEqual([]);
  });

  it('no gate without a world or a chair below a head coach; a new position coach can call only clock plays', () => {
    expect(learnedOf(null)).toBeNull();
    const world = seatedWorld();
    const set = learnedOf(world)!;
    expect(set).not.toBeNull();
    const clock = full.FULL_PLAYS.filter((p) => p.kind === 'kneel' || p.kind === 'spike').map((p) => p.id).sort();
    expect(clock.length).toBeGreaterThan(0);
    expect([...set].sort()).toEqual(clock);
    // He leaves the chair: no gate.
    for (const j of world.jobs.values()) if (j.holderPersonId === world.userPersonId) world.jobs.set(j.id, { ...j, holderPersonId: null });
    expect(learnedOf(world)).toBeNull();
  });

  it("a real game week's install meetings and practice make the sheet's book plays callable; the console marks the rest", () => {
    const built = seasons.buildSeason(CONTENT, 'pro_2026', { season: 2026, seedHex: SEED });
    const sp = SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, seatTeamKey: built.spec.teams[0]!.key });
    sp.advanceToGame();
    const wl = SeatWeekLoop.open(sp)!;
    for (let i = 0; i < 300 && !wl.atGameDay; i++) {
      const r = wl.step('decision');
      if (r.stop === 'decision') wl.choose(r.item!.id, r.item!.defaultChoice);
    }
    wl.finish();
    const sheets = wl.sheets();
    const exposure = wl.installFor(sheets);
    // The real week teaches: at least one box met on and practiced (H1.1.1 week template).
    expect(exposure.items.some((x) => x.meeting === true && x.practiceReps > 0)).toBe(true);
    const lessons = weekBookLearning(sheets, exposure, wl.selfScout !== null);
    expect(lessons[0]!.way).toBe('install');
    expect(lessons.filter((l) => l.way === 'practice').length).toBeGreaterThan(0);

    const world = seatedWorld();
    const book = new Set(full.bookIds(turnover.workingBook(world, world.userPersonId!)!.book));
    const taughtInBook = lessons[0]!.ids.filter((id) => book.has(id));
    expect(taughtInBook.length).toBeGreaterThan(0);
    learnFromWeek(world, lessons);
    const learned = learnedOf(world)!;
    // Plays installed in a meeting and repped twice or more reach the call line; plays outside his boss's book never do.
    const twice = new Set(lessons.filter((l) => l.way === 'practice').slice(0, 2).flatMap((l) => l.ids));
    const callable = taughtInBook.filter((id) => twice.has(id));
    expect(callable.length).toBeGreaterThan(0);
    for (const id of callable) expect(learned.has(id)).toBe(true);
    const clock = new Set(full.FULL_PLAYS.filter((p) => p.kind === 'kneel' || p.kind === 'spike').map((p) => p.id));
    const outside = lessons[0]!.ids.filter((x) => !book.has(x) && !clock.has(x));
    for (const id of outside) expect(learned.has(id)).toBe(false);

    // The console at kickoff: entries carry the learned mark the call sheet shows.
    const cfg = gatedConsole(wl.consoleConfig([]), learned) as ConsoleConfig;
    expect(cfg.learned).toBe(learned);
    const off = cfg.sheets.offense!;
    const st = openRequest(initialConsole(cfg), {
      request: { requestId: 1, type: 'snapping_call', side: 0, options: [], deadlinePlayClockTenths: 150, windowTenths: null, defaultOptionId: null },
      situation: { down: 1, distance: 10, toGoal: 75, twoMinute: false, lastPlayOfHalf: false, scoreDiff: 0, personnel: null, suddenChange: false, noHuddle: false },
      kind: 'scrimmage', playClockTenths: 400, atMs: 0, personnelOnField: '11', insideTwoMinute: false,
      legal: { timeout: true, challenge: false }, timeoutReason: null, challengeReason: null, offenseSetTenths: 150, afterTimeout: false, suggestion: null,
    });
    expect(st.open?.unit).toBe('offense');
    const focusAll = off.boxes.map((b) => ({ ...st, focus: { ...st.focus, boxId: b.id } }));
    const views = focusAll.flatMap((c) => buildConsoleView({
      console: c, atMs: 0, personnelOnField: '11', opponentPersonnel: null, booth: null, tendency: null, challengesLeft: 2, keyFor: () => null,
      strip: { period: 1, clockTenths: 9000, clockRunning: true, score: [0, 0], down: 1, distance: 10, spot: { side: 'own', yard: 25 }, hash: 'middle', timeoutsLeft: [3, 3], playClockLengthTenths: 400, shortClock: false },
    }).sheet.boxes.filter((b) => b.focused).flatMap((b) => b.entries));
    expect(views.length).toBeGreaterThan(0);
    for (const v of views) {
      const e = off.boxes.flatMap((b) => b.entries).find((x) => x.id === v.id)!;
      const id = (e.call as { playContentId?: string | null }).playContentId ?? null;
      expect(v.learned).toBe(id === null || learned.has(id));
    }
    // After one week some sheet plays are callable and some are not yet: both marks show.
    expect(views.some((v) => v.learned)).toBe(true);
    expect(views.some((v) => !v.learned)).toBe(true);
    expect(gatedConsole(cfg, null)).toBe(cfg);
  });

  it("the desk drafts from the head coach's own book: every sheet play is in his book, a new head brings a new book", () => {
    const world = seatedWorld();
    const boss = bossBookOf(world)!;
    expect(boss).not.toBeNull();
    const clock = new Set(full.FULL_PLAYS.filter((p) => p.kind === 'kneel' || p.kind === 'spike').map((p) => p.id));
    const inBook = new Set([...boss.ids, ...clock]);
    const desk = new FootballDesk({ teamId: boss.teamId, ruleSetId: 'college_2026', level: 'college' });
    // The generic starter book holds plays outside his boss's book.
    expect([...desk.playbook.plays.keys()].some((id) => !inBook.has(id))).toBe(true);
    expect(desk.adoptBook(boss.ids)).toBe(true);
    expect(desk.adoptBook(boss.ids)).toBe(false);
    expect([...desk.playbook.plays.keys()].sort()).toEqual([...inBook].filter((id) => full.FULL_PLAYS.some((p) => p.id === id) || full.FULL_DEFENSE.some((d) => d.id === id)).sort());
    const sheets = desk.sheets();
    const sheetPlays = [...sheets.offense.boxes, ...sheets.defense.boxes].flatMap((b) => b.entries.map((e) => e.call.playId));
    expect(sheetPlays.length).toBeGreaterThan(0);
    for (const id of sheetPlays) expect(inBook.has(id)).toBe(true);
    // The starter book is unchanged by the generalised builder.
    expect([...pb.starterBook('1').book.plays.keys()].length).toBe(20);
  });
});
