// Click-through of the career's room screens (audit item 8, part 7; Marlon 2026-11-29: "test every button"):
// the meeting screen (player picker, talk responses, demotion prompts) and the locker room's talks picker,
// crisis panel and captains panel, each rendered through its real route from a live career year. Every button
// the markup shows is pressed by sending the intent its onClick sends (read from the button's data attributes),
// through the same host the app uses (app-root/sources/team.ts), and the test checks the career state changed
// the way the button says. The browser crawler (scripts/ui/click-through.ts) presses the same buttons in the DOM.
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generation, loop, turnover, type season as seasons } from '@gm/world';
import { gameCalling, newgame, play } from '@gm/app-services';
import { peopleHostFor, peopleWorkHostFor } from '../../src/app-root/sources/team.ts';
import type { SeatWorld } from '../../src/app-root/port.ts';
import { peopleRoutes, peopleWorkRoutes, PEOPLE_SCREEN_IDS, PEOPLE_WORK_SCREEN_IDS } from '../../src/screens/people/index.ts';
import { screenById, type RouteTable } from '../../src/shell/index.ts';
import { resolverFor } from '../../src/app-root/ConsoleHost.tsx';
import { DEFAULT_KEYMAP } from '../../src/shell/keymap.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
/** TEST DOUBLE for the world's own games (not a result model). */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function careerYear(level: 'pro' | 'college' = 'pro'): { y: play.CareerYear; seat: SeatWorld } {
  const app = newgame.appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026,
  });
  const world = loop.createWorld({ setup, content: app.content, names: app.names, ...newgame.worldLogInput() });
  const teamId = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === level)!.id;
  // The seat team's head coach (highest rung) stands in for the user, as in the service tests.
  const job = [...world.jobs.values()].filter((x) => x.teamId === teamId && x.holderPersonId !== null).sort((a, b) => b.rung - a.rung || a.id - b.id)[0]!;
  world.userPersonId = job.holderPersonId!;
  const y = play.CareerYear.start({ world, content: CONTENT, seatTeamId: teamId, games: doubleGames, resolver: 'reference' });
  const seat: SeatWorld = { world: world as never, teamId, userPersonId: world.userPersonId, level, leagueRules: level === 'pro' ? CONTENT.proLeagueRules : CONTENT.collegeLeagueRules, ruleSetId: `${level}_2026`, year: y };
  return { y, seat };
}

/** Renders one route as the shell would, with the address's view options; setView and navigate are recorded. */
function show(routes: RouteTable, id: string, view: Record<string, string> = {}): { html: string; navigated: string[]; views: Record<string, string>[] } {
  const navigated: string[] = [], views: Record<string, string>[] = [];
  const screen = screenById(id)!;
  const node = routes[id]!.render({ screen, location: { path: screen.route, screenId: id, params: {}, view }, readOnly: false, navigate: (to: string) => navigated.push(to), setView: (v: Record<string, string>) => views.push(v) } as never);
  const html = renderToStaticMarkup(createElement('div', null, node as ReactNode));
  if (process.env.GM_DUMP_ROOM) appendFileSync(process.env.GM_DUMP_ROOM, `\n<!-- ${id} ${JSON.stringify(view)} -->\n${html}\n`);
  return { html, navigated, views };
}
/** Every value of a data attribute in the markup, in order. */
const attrs = (html: string, name: string): string[] => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1]!);
const unescape = (s: string): string => s.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

describe('room screens click-through (career year)', () => {
  it('meeting screen: the picker opens a player, every response button holds the talk it names, demotion buttons answer the prompt', () => {
    const { y, seat } = careerYear();
    y.delegateWeek(); // the first pass records roles and elects the captains
    let redraws = 0;
    const host = peopleWorkHostFor(seat, () => { redraws++; });
    const routes = peopleWorkRoutes(host);
    const world = y.world;

    // The picker: one button per talkable player; a press opens him (the route sets ?person=).
    const first = show(routes, PEOPLE_WORK_SCREEN_IDS.meeting);
    const picks = attrs(first.html, 'data-pick').map(Number);
    expect(picks.length).toBe((world.rosters.get(seat.teamId) ?? []).length);
    // A head coach may talk to the whole roster (L1.5.2).
    expect(new Set(picks)).toEqual(new Set(world.rosters.get(seat.teamId)));

    // Open a starter; the talk subjects and responses render; promises only of the judged type, no hand-offs.
    const starter = play.rosterStandings(world, seat.teamId).find((p) => p.role === 'starter' && p.unit === 'offense')!;
    const open = show(routes, PEOPLE_WORK_SCREEN_IDS.meeting, { person: String(starter.id) });
    expect(open.html).toContain(`data-person="${starter.id}"`);
    const responses = attrs(open.html, 'data-response');
    expect(responses.length).toBeGreaterThan(3);
    expect(responses.every((r) => !r.endsWith(':delegate'))).toBe(true);
    const promised = responses.filter((r) => r.includes(':promise:')).map((r) => r.split(':')[2]);
    const PRO_PROMISES = ['start', 'snap_share', 'touches', 'targets', 'position', 'compete', 'hear_first', 'speak_to_gm'];
    expect(promised.every((t) => PRO_PROMISES.includes(t!))).toBe(true);
    expect(new Set(promised)).toEqual(new Set(PRO_PROMISES));

    // Press every response button: each holds a talk (or he declines, in words), never an error, and the reply shows.
    // A usage promise's button sends the size its controls show (games, share or per game, position), as its onClick does.
    const talksBefore = play.playerTalksState(world).talks.length;
    for (const r of responses) {
      const li = open.html.slice(open.html.indexOf(`data-response="${r}"`)).split('</li>')[0]!;
      const sizer = /data-promise-size="([a-z_]+)"/.exec(li)?.[1];
      const num = (k: string) => Number(new RegExp(`value="([0-9.]+)"[^>]*data-size="${k}"|data-size="${k}"[^>]*value="([0-9.]+)"`).exec(li)?.slice(1).find(Boolean));
      const pos = /<option value="([A-Z]+)" selected/.exec(li)?.[1];
      const size = sizer === undefined ? undefined
        : sizer === 'snap_share' ? { games: num('games'), snapPct: num('amount') }
          : sizer === 'position' ? { games: num('games'), position: pos! } : { games: num('games'), perGame: num('amount') };
      if (sizer) {
        expect(size!.games, r).toBe(1);
        if ('snapPct' in size!) expect(size.snapPct).toBeGreaterThanOrEqual(5);
        if ('perGame' in size!) expect(size.perGame).toBeGreaterThanOrEqual(1);
        if ('position' in size!) expect(size.position).toBe(starter.slot);
      }
      host.dispatch({ kind: 'say', personId: starter.id, responseId: unescape(r), ...(size ? { size } : {}) });
      expect(host.lastLine!(), r).not.toMatch(/needs a|threshold/);
      const line = host.lastLine!()!;
      expect(line, r).not.toMatch(/not on the roster|does not hold|not judged|is not one you can give/);
      expect(line.length).toBeGreaterThan(5);
    }
    expect(play.playerTalksState(world).talks.length).toBe(talksBefore + responses.length);
    expect(redraws).toBe(responses.length);
    const after = show(routes, PEOPLE_WORK_SCREEN_IDS.meeting, { person: String(starter.id) });
    expect(after.html).toContain('data-last-line');
    expect(after.html).not.toContain('You have not talked with him');
    // A promise press puts a promise on the ledger, shown on the promises tab.
    const promises = play.playerTalksState(world).promises.filter((p) => p.toPersonId === starter.id);
    if (responses.some((r) => r.includes(':promise:'))) {
      expect(promises.length).toBeGreaterThan(0);
      // Each sized promise carries the size its controls sent.
      for (const p of promises.filter((x) => play.USAGE_PROMISE_TYPES.includes(x.type))) expect(p.measure.games).toBe(1);
      expect(show(routes, PEOPLE_WORK_SCREEN_IDS.meeting, { person: String(starter.id), tab: 'promises' }).html).toContain(`data-promise="${promises[0]!.id}"`);
    }

    // The roster meeting (L5.2.3): one button per predicted role; each press logs him with that role.
    const raise = attrs(after.html, 'data-raise');
    expect(raise).toEqual(['starter', 'rotation', 'special_teams', 'practice_squad', 'cut']);
    for (const r of raise) {
      host.dispatch({ kind: 'raiseInMeeting', personId: starter.id, predicted: r });
      expect(host.lastLine!()).toMatch(/^Raised in the roster meeting as /);
    }
    expect(y.rosterMeetingLog().map((x) => x.predicted)).toEqual(raise);
    // The speak-to-GM promise made by the press above is kept at the roster meeting a week on.
    expect(play.playerTalksState(world).promises.filter((p) => p.type === 'speak_to_gm' && p.toPersonId === starter.id).map((p) => p.status)).toEqual(['open']);

    // Demotion prompts: drop starters a role, then each choice button answers one prompt and clears it.
    const st = play.rosterStandings(world, seat.teamId);
    const drop = st.filter((p) => p.role === 'starter').slice(0, 3);
    play.playerTalksWeek(world, seat.teamId, st.map((p) => (drop.some((d) => d.id === p.id) ? { ...p, role: 'rotation' as const } : p)));
    const dem = show(routes, PEOPLE_WORK_SCREEN_IDS.meeting);
    const waiting = attrs(dem.html, 'data-demotion').map(Number);
    expect(new Set(waiting)).toEqual(new Set(drop.map((d) => d.id)));
    const choices = attrs(dem.html, 'data-choice');
    expect(choices.slice(0, 3)).toEqual(['tell_now', 'position_coach', 'say_nothing']);
    waiting.forEach((id, i) => {
      const choice = play.DEMOTION_CHOICES[i % 3]!;
      host.dispatch({ kind: 'answerDemotion', playerId: id, choice });
      expect(host.lastLine!()).toMatch(/^Done/);
      expect(y.demotions().some((d) => d.playerId === id)).toBe(false);
    });
    expect(show(routes, PEOPLE_WORK_SCREEN_IDS.meeting).html).not.toContain('data-demotion=');
    // A second answer for the same player is refused in words, not thrown.
    host.dispatch({ kind: 'answerDemotion', playerId: waiting[0]!, choice: 'tell_now' });
    expect(host.lastLine!()).toMatch(/^No demotion waiting/);
  }, 600_000);

  it('college meeting screen: the redshirt talk offers redshirt promises; no roster meeting or speak-to-GM', () => {
    const { y, seat } = careerYear('college');
    const host = peopleWorkHostFor(seat, () => {});
    const routes = peopleWorkRoutes(host);
    const world = y.world;
    const id = (world.rosters.get(seat.teamId) ?? [])[0]!;
    Object.assign(world.people.get(id)!.playing!.eligibility.college, { clockStartYear: 2026, redshirtUsed: false });
    const open = show(routes, PEOPLE_WORK_SCREEN_IDS.meeting, { person: String(id) });
    expect(attrs(open.html, 'data-raise')).toEqual([]);
    const responses = attrs(open.html, 'data-response');
    expect(responses.some((r) => r.endsWith(':promise:speak_to_gm'))).toBe(false);
    const red = responses.filter((r) => r.startsWith('redshirt:promise:'));
    expect(red).toEqual(['redshirt:promise:redshirt', 'redshirt:promise:no_redshirt']);
    for (const r of red) {
      host.dispatch({ kind: 'say', personId: id, responseId: r });
      expect(host.lastLine!(), r).not.toMatch(/not judged|is not one you can give|is past the redshirt line this season|no redshirt line in this rule set|under the age model/);
    }
    // A player under the age model (enrolled 2027 on): the press is refused in words.
    const other = (world.rosters.get(seat.teamId) ?? [])[1]!;
    Object.assign(world.people.get(other)!.playing!.eligibility.college, { clockStartYear: 2027, redshirtUsed: false });
    host.dispatch({ kind: 'say', personId: other, responseId: 'redshirt:promise:redshirt' });
    expect(host.lastLine!()).toMatch(/age model/);
  }, 600_000);

  it('player card: "schedule a meeting" opens the meeting screen on that player', () => {
    const { seat, y } = careerYear();
    const routes = peopleRoutes(peopleHostFor(seat));
    const id = (y.world.rosters.get(seat.teamId) ?? [])[0]!;
    // The card's button sends { kind: 'meeting', subjectKey: 'meeting.one_on_one' }; the people routes turn it into the address.
    const navigated: string[] = [];
    const screen = screenById(PEOPLE_SCREEN_IDS.lockerRoom)!;
    const el = routes[PEOPLE_SCREEN_IDS.lockerRoom]!.render({ screen, location: { path: screen.route, screenId: screen.id, params: {}, view: {} }, readOnly: false, navigate: (to: string) => navigated.push(to), setView: () => {} } as never) as { props: { onIntent(i: unknown): void } };
    el.props.onIntent({ kind: 'meeting', personId: id, subjectKey: 'meeting.one_on_one' });
    expect(navigated).toEqual([`/people/meeting?person=${id}`]);
  }, 600_000);

  it('locker room: talks picker, crisis panel and captains panel buttons change the career', () => {
    const { y, seat } = careerYear();
    const world = y.world;
    let redraws = 0;
    const host = peopleHostFor(seat, () => { redraws++; });
    const routes = peopleRoutes(host);
    const room = () => show(routes, PEOPLE_SCREEN_IDS.lockerRoom).html;

    // Talks picker: every pregame and postgame button queues its talk for the next game; None clears it.
    let html = room();
    const themes = attrs(html, 'data-pregame');
    const tones = attrs(html, 'data-postgame');
    expect(themes).toEqual(['calm_detailed', 'emotional', 'challenge_unit', 'keys', 'say_little', 'player_speaks', 'none']);
    expect(tones).toEqual(['proud', 'level', 'demanding', 'angry', 'brief', 'none']);
    for (const t of themes) {
      host.roomDispatch!({ kind: 'queuePregame', theme: t === 'none' ? null : t });
      expect(y.lockerRoom().queued.pregame).toBe(t === 'none' ? null : t);
    }
    for (const t of tones) {
      host.roomDispatch!({ kind: 'queuePostgame', tone: t === 'none' ? null : t });
      expect(y.lockerRoom().queued.postgame).toBe(t === 'none' ? null : t);
    }
    host.roomDispatch!({ kind: 'queuePregame', theme: 'keys' });
    host.roomDispatch!({ kind: 'queuePostgame', tone: 'level' });
    expect(room()).toContain('data-pregame="keys" aria-pressed="true"');
    // The queued talk is given after the next seat game and shows in the talks given.
    const n = y.lockerRoom().talks.length;
    for (let i = 0; i < 8 && y.lockerRoom().talks.length === n; i++) y.delegateWeek();
    const given = y.lockerRoom().talks.at(-1)!;
    expect(given.pregame).toBe('keys');
    expect(given.postgame).toBe('level');
    expect(room()).toContain(`data-talk-game="${given.gameId}"`);
    // No halftime buttons outside a game at halftime.
    expect(room()).not.toContain('data-halftime-open');

    // Captains: elected at the first pass. Veto one and pick his replacement; the second change is refused.
    html = room();
    const caps = attrs(html, 'data-captain').map(Number);
    expect(caps).toHaveLength(6);
    expect(attrs(html, 'data-veto').map(Number)).toEqual(caps);
    const replacement = (world.rosters.get(seat.teamId) ?? []).find((id) => !caps.includes(id))!;
    host.roomDispatch!({ kind: 'vetoCaptain', out: caps[0]!, in: replacement });
    expect(host.roomLine!()).toMatch(/Veto made/);
    expect(y.captains().captains.map((c) => c.id)).toContain(replacement);
    expect(y.captains().captains.map((c) => c.id)).not.toContain(caps[0]);
    html = room();
    expect(html).not.toContain('data-veto=');
    expect(html).not.toContain('data-appoint=');
    host.roomDispatch!({ kind: 'appointCaptains', ids: [caps[1]!] });
    expect(host.roomLine!()).toMatch(/^The captains were already changed/);

    // Crisis panel: an off-field incident opened on a roster player; every act button runs and is marked done.
    expect(room()).toContain('No open crisis');
    const s = play.lockerRoomState(world);
    const subject = (world.rosters.get(seat.teamId) ?? []).find((id) => world.people.get(id)?.origin === 'generated')!;
    s.crisis.queue.push({ seq: s.crisis.nextSeq++, trigger: { typeId: 'off_field_incident', teamId: seat.teamId, subjectIds: [subject], causeEventIds: [], date: world.date, severity: 1 }, severity: 1, queuedOn: world.date });
    play.lockerRoomWeek(world, seat.teamId, 'pro');
    html = room();
    const crisisId = Number(attrs(html, 'data-crisis')[0]);
    expect(crisisId).toBeGreaterThan(0);
    expect(html).not.toContain('crisis.off_field_incident.title'); // shown in words
    const acts = attrs(html, 'data-act');
    expect(acts.length).toBeGreaterThan(3);
    const ordersBefore = play.lockerRoomState(world).crisis.open.find((c) => c.id === crisisId)!.actIds.length;
    for (const a of acts) {
      if (!play.lockerRoomState(world).crisis.open.some((c) => c.id === crisisId)) break; // an act may close it
      host.roomDispatch!({ kind: 'crisisAct', crisisId, actId: a });
      expect(host.roomLine!(), a).toMatch(/^Done/);
    }
    const still = play.lockerRoomState(world).crisis.open.find((c) => c.id === crisisId);
    if (still) {
      expect(still.actIds.length).toBe(ordersBefore + acts.length);
      expect(attrs(room(), 'data-taken').every((t) => t === 'true')).toBe(true);
    }
    expect(redraws).toBeGreaterThan(themes.length + tones.length);
  }, 600_000);

  it('halftime: in a game on the console stopped at halftime, the halftime buttons give the talk', () => {
    const { y, seat } = careerYear();
    const host = peopleHostFor(seat);
    const routes = peopleRoutes(host);
    for (let i = 0; i < 8 && y.season.nextSeatGame() === null; i++) y.delegateWeek();
    const session = y.season.openGame({ console: gameCalling.staffConsoleConfig('pro_2026', 'room-test', DEFAULT_KEYMAP.bindings), resolve: resolverFor(DEFAULT_KEYMAP.bindings), keyIntervalMs: 250, startMs: 0, liveMs: () => 6000, keep: [], watch: null, halftimeStop: true });
    expect(session.halftime).toBe(true);
    const html = show(routes, PEOPLE_SCREEN_IDS.lockerRoom).html;
    const themes = attrs(html, 'data-halftime');
    expect(themes.length).toBe(6);
    host.roomDispatch!({ kind: 'halftimeTalk', theme: themes[1]! });
    expect(host.roomLine!()).toMatch(/Halftime talk given/);
    expect(session.halftimeTalkGiven).not.toBeNull();
    expect(show(routes, PEOPLE_SCREEN_IDS.lockerRoom).html).not.toContain('data-halftime-open');
  }, 600_000);
});
