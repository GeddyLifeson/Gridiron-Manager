// The new-game flow (Marlon 2026-11-26): history length up to 1869, the history played by the real game,
// rerun with a fresh seed, the coach confirmed against the world, and the world handed to the career.
// The world is a trimmed cut of the real content (4 clubs, 4 schools) so the real engine runs in seconds.
import { describe, expect, it } from 'vitest';
import * as career from '@gm/career';
import { seedFromHex, stream } from '@gm/engine-core';
import { contracts, generation, loop, season, turnover } from '@gm/world';
import { newgame } from '../../src/index.ts';
import { replayGame } from '../../src/play/film-catalogue.ts';

function trimmed(clubs: number, schools: number): newgame.AppWorldContent {
  const app = newgame.appWorldContent();
  const c = app.content;
  const keepClubs = c.pro.league.clubs.slice(0, clubs);
  const clubIds = new Set(keepClubs.map((x) => x.id));
  const conf = c.college.conferences[0]!;
  const schoolIds = new Set(conf.memberIds.slice(0, schools));
  return {
    ...app,
    content: {
      ...c,
      pro: { league: { ...c.pro.league, clubs: keepClubs }, stadiums: c.pro.stadiums.filter((s) => clubIds.has(s.clubId)), rivalries: c.pro.rivalries.filter((r) => clubIds.has(r.a) && clubIds.has(r.b)) },
      college: {
        ...c.college, conferences: [{ ...conf, memberIds: [...schoolIds] }], independents: [],
        schools: c.college.schools.filter((s) => schoolIds.has(s.id)), rivalries: c.college.rivalries.filter((r) => schoolIds.has(r.a) && schoolIds.has(r.b)),
      },
      collegeLevelsBySize: { full: ['college_top'], standard: ['college_top'], small: ['college_top'] },
    },
  };
}

const CONTENT = trimmed(4, 4);
const CHOICE: newgame.WorldChoice = { seedHex: '00000000000a11ce', size: 'small', historySeasons: 2, careerStartYear: 2026 };

describe('history length choices', () => {
  it('offers a few seasons up to the full span back to 1869, and refuses longer', () => {
    const c = newgame.historyChoices(2026);
    expect(c.at(-1)).toEqual({ seasons: 157, firstSeasonYear: 1869, full: true });
    expect(c.every((x, i) => i === 0 || x.seasons > c[i - 1]!.seasons)).toBe(true);
    expect(newgame.worldChoiceProblems({ ...CHOICE, historySeasons: 5 })).toEqual([]);
    expect(newgame.worldChoiceProblems({ ...CHOICE, historySeasons: 158 })[0]).toMatch(/1869/);
    expect(newgame.worldChoiceProblems({ ...CHOICE, seedHex: 'xyz' })[0]).toMatch(/seed/);
  });
  it('estimates from the baked data, marked provisional until the master run lands', () => {
    const e = newgame.estimate(newgame.FALLBACK_BAKED, { ...CHOICE, historySeasons: 10 });
    expect(e.provisional).toBe(true);
    expect(e.seconds).toBe(10 * newgame.MEASURED_SECONDS_PER_SEASON_SMALL);
  });
});

describe('the history run as the app plays it (Marlon 2026-11-30: bar empty, timer wrong, a season far too slow)', { timeout: 300_000 }, () => {
  it('plays on the reference resolver and reports a bar that only fills, game by game, with scores and leaders', () => {
    let t = 0;
    const progress: newgame.Progress[] = [];
    // No game port given: the app's default. A fake clock 100 ms per read, so the quarter-second reports fire.
    const d = newgame.runDraft(CHOICE, 0, { binding: { content: CONTENT }, now: () => (t += 100), onProgress: (p) => progress.push(p) });
    expect(newgame.HISTORY_RESOLVER).toBe('reference');
    expect(d.film.length).toBeGreaterThan(0);
    expect(d.film.every((g) => g.resolverId === 'reference')).toBe(true);
    const lastTry = progress.filter((p) => p.seedStep === progress.at(-1)!.seedStep);
    const fr = lastTry.map((p) => p.fraction);
    expect(fr.every((x, i) => i === 0 || x >= fr[i - 1]!)).toBe(true);
    expect(fr.at(-1)).toBe(1);
    // Reports inside a week, not only at its start: more reports than weeks, and part-filled values between seasons.
    const weekReports = lastTry.filter((p) => p.week >= 0);
    expect(weekReports.length).toBeGreaterThan(new Set(weekReports.map((p) => `${p.seasonYear}:${p.week}`)).size);
    expect(fr.some((x) => x > 0 && x < 0.5)).toBe(true);
    expect(fr.some((x) => x > 0.5 && x < 1)).toBe(true);
    expect(weekReports.every((p) => p.seasonGames > 0 && p.seasonGamesPlayed <= p.seasonGames)).toBe(true);
    expect(weekReports.some((p) => p.recent.length > 0 && p.recent[0]!.home.length > 0)).toBe(true);
    expect(weekReports.some((p) => p.leaders.length > 0 && p.leaders[0]!.wins > 0)).toBe(true);
    expect(lastTry.at(-1)!.elapsedMs).toBeGreaterThan(0);
  });
});

describe('a draft of the past, rerun, and the start', { timeout: 300_000 }, () => {
  const client = newgame.inlineClient({ binding: { content: CONTENT, games: season.historyGamePort({ resolver: 'reference' }) } });
  it('plays every season with the real game, reports progress, reruns with a fresh seed, never touches baked data, and starts the career', async () => {
    const bakedBefore = newgame.bakedFingerprint(newgame.FALLBACK_BAKED);
    const progress: newgame.Progress[] = [];
    const a = await client.run(CHOICE, 0, (p) => progress.push(p));
    // A first try that fails validation is redone once with seed plus 1 (X10.3.2); progress says which try.
    // (The trimmed world fails the rivalry check, so both tries run here and failedTwice is set.)
    const lastTry = progress.filter((p) => p.seedStep === a.seedStep);
    const ends = lastTry.filter((p) => p.week === -1);
    expect(ends.map((p) => p.done)).toEqual([1, 2]);
    expect(ends[0]!.seasonYear).toBe(2024);
    // Week reports come before each season's end, with the games count rising.
    expect(lastTry.filter((p) => p.week >= 0 && p.seasonYear === 2024).length).toBeGreaterThan(1);
    expect(ends[1]!.gamesPlayed).toBeGreaterThan(ends[0]!.gamesPlayed);
    expect(ends.every((p) => p.champions.length >= 1)).toBe(true);
    expect(a.seasonsRun).toBe(2);
    expect(a.firstSeasonYear).toBe(2024);
    expect(a.seedHex).toBe(CHOICE.seedHex);
    expect(a.seasons.map((s) => s.seasonYear)).toEqual([2025, 2024]);
    expect(a.teams.length).toBeGreaterThan(0);
    // Every world system runs in the played past (Marlon 2026-11-30): none is left out of it.
    expect(a.unbound).toEqual([]);

    // Rerun: a new seed derived from the first, a different past.
    const b = await client.run(CHOICE, 1, () => {});
    expect(b.seedHex).toBe(loop.rerunSeedHex(CHOICE.seedHex, 1));
    expect(b.seedHex).not.toBe(a.seedHex);
    expect(b.worldCode).not.toBe(a.worldCode);
    expect(newgame.bakedFingerprint(newgame.FALLBACK_BAKED)).toBe(bakedBefore);

    // The legends browser over the draft: search finds teams; a team page opens.
    const s = await client.legends({ search: '' });
    expect(s.search!.rows.length).toBeGreaterThan(0);
    const team = b.teams[0]!;
    const page = await client.legends({ link: { kind: 'team', id: team.id } });
    expect(page.page!.link).toEqual({ kind: 'team', id: team.id });
    expect(page.names[`team:${team.id}`]).toBe(team.name);

    // The coach: a nobody start from an origin card passes the checks against this world.
    const opts = await client.coachOptions();
    expect(opts.teams.length).toBeGreaterThan(0);
    const choices: career.coach.CreationChoices = { ...career.coach.choicesFromOrigin('college_player_staying_on', 'college', 7), name: { first: 'Pat', last: 'Doe' } };
    const v = await client.validateCoach(choices);
    expect(v.problems).toEqual([]);
    const started = await client.start(choices, 'career-1');
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.start.careerStartYear).toBe(2026);
    expect(started.start.seedHex).toBe(b.seedHex);
    expect(started.start.rerun).toBe(1);
    expect(started.start.level).toBe('college');
    expect(started.start.ruleSetId).toBe('college_2026');
    expect(started.start.coach.name).toEqual({ first: 'Pat', last: 'Doe' });
    expect(started.world.date.seasonYear).toBe(2026);
    expect(started.world.teams.length).toBe(8);
    // The contracts step runs in the history: the pro clubs hold player contracts (C6, PR 273 wired).
    expect(contracts.contractsOf(started.world).active.length).toBeGreaterThan(0);
    // The start's hash is the history's; the career world also holds him now (X10.4.2), so its own hash differs.
    expect(loop.worldHash(started.world)).not.toBe(started.start.worldHash);
    // He is in the world as one more person with a past, holding no job: his first job comes by fit (Marlon 2026-11-29).
    const me = started.start.coach.personId;
    expect(started.world.userPersonId).toBe(me);
    expect(started.world.people.get(me)?.origin).toBe('user');
    expect([...started.world.jobs.values()].some((j) => j.holderPersonId === me)).toBe(false);
    const chairs = started.start.firstJobChairs ?? [];
    expect(chairs.length).toBeGreaterThan(0);
    for (const c of chairs) { const j = started.world.jobs.get(c.seatId)!; expect(career.positions.CATALOGUE.position(j.positionId).cascadeKind).toBe(turnover.FIRST_JOB_KIND); expect(j.holderPersonId).toBeNull(); }
    expect(turnover.userJobsOf(started.world).held.map((h) => h.seatId).sort()).toEqual(chairs.map((c) => c.seatId).sort());
    // His background (a college player who stayed on) is logged; facts inside this short history name real staffs and give ties.
    const facts = started.world.log.ofType(loop.USER_BACKGROUND);
    expect(facts.length).toBeGreaterThan(0);
    const last = started.world.seasons.at(-1)!.seasonYear;
    const inside = facts.filter((e) => e.payload.in_world === true && e.where.teamId !== null);
    expect(turnover.userTies(started.world, last).size > 0).toBe(inside.length > 0);
    expect(generation.decodeWorldCode(started.start.worldCode).ok).toBe(true);
    // No team named: the coach takes an entry seat at a college program, drawn from the seeds.
    expect(choices.firstTeamId).toBeNull();
    expect(started.start.seatKind).toBe('entry');
    expect(opts.teams.find((t) => t.id === started.start.seatTeamId)?.level).toBe('college');
    expect(started.start.seatTeamName).toBe(opts.teams.find((t) => t.id === started.start.seatTeamId)?.name);

    // The save's recipe rebuilds the same start in a fresh client (a loaded career save). The app runs the
    // new game and the load through one client setup, so the fresh client gets the same game port: the world
    // is a pure function of seed and game port, and the tick engine plays a different past than the reference.
    const recipe = JSON.parse(JSON.stringify(started.start.recipe)) as newgame.CareerRecipe;
    expect(recipe.worldHash).toBe(started.start.worldHash);
    const fresh = newgame.inlineClient({ binding: { content: CONTENT, games: season.historyGamePort({ resolver: 'reference' }) } });
    await fresh.run(recipe.choice, recipe.rerun, () => {});
    const again = await fresh.start(recipe.choices, 'career-1');
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.start.worldHash).toBe(started.start.worldHash);
    expect(again.start.seatTeamId).toBe(started.start.seatTeamId);
    expect(again.start.coach.personId).toBe(started.start.coach.personId);
    expect(again.start.firstJobChairs).toEqual(started.start.firstJobChairs);
    expect(loop.worldHash(again.world)).toBe(loop.worldHash(started.world));
    expect(newgame.rebuildMismatch(recipe, again.start)).toBeNull();
  });

  it('keeps every history game for the save\'s film catalogue, and a kept game replays to its score', () => {
    const d = newgame.runDraft(CHOICE, 0, { binding: { content: CONTENT, games: season.historyGamePort({ resolver: 'reference' }) }, filmResolver: 'reference' });
    const games = d.built.world.seasons.reduce((n, x) => n + x.games, 0);
    expect(d.film.length).toBeGreaterThan(0);
    expect(d.film.length).toBe(games);
    expect(new Set(d.film.map((g) => g.seasonYear))).toEqual(new Set([2024, 2025]));
    const g = d.film[Math.floor(d.film.length / 2)]!;
    expect(g.teams).toBeUndefined();
    expect(replayGame(g).score).toEqual(g.score);
  });

  it('the same choice and rerun give the same world (the history is a pure function of its seed)', () => {
    const one = newgame.runDraft(CHOICE, 0, { binding: { content: CONTENT, games: season.historyGamePort({ resolver: 'reference' }) } });
    const two = newgame.runDraft(CHOICE, 0, { binding: { content: CONTENT, games: season.historyGamePort({ resolver: 'reference' }) } });
    expect(loop.worldHash(two.built.world)).toBe(loop.worldHash(one.built.world));
  });
});

describe('rebuilding a career world in one process', { timeout: 300_000 }, () => {
  const reference = () => season.historyGamePort({ resolver: 'reference' });
  const coach: career.coach.CreationChoices = { ...career.coach.choicesFromOrigin('college_player_staying_on', 'college', 7), name: { first: 'Pat', last: 'Doe' } };
  const startHash = async (c: newgame.NewGameClient) => {
    const s = await c.start(coach, 'career-1');
    if (!s.ok) throw new Error('start refused');
    return s.start;
  };

  it('gives the same world whatever the process did before (no state leaks between runs)', async () => {
    // A: a fresh client that only rebuilds rerun 1.
    const a = newgame.inlineClient({ binding: { content: CONTENT, games: reference() } });
    await a.run(CHOICE, 1, () => {});
    const first = await startHash(a);
    // B: another client that first does what the new-game screen does (choices, estimate, a draft, the
    // legends browser, the coach cards, a different seed), then rebuilds rerun 1.
    const b = newgame.inlineClient({ binding: { content: CONTENT, games: reference() } });
    await b.choices(2026);
    newgame.estimate(newgame.FALLBACK_BAKED, CHOICE);
    await b.run({ ...CHOICE, seedHex: '00000000000b0b00' }, 0, () => {});
    await b.legends({ search: '' });
    await b.coachOptions();
    await b.run(CHOICE, 0, () => {});
    await b.run(CHOICE, 1, () => {});
    const second = await startHash(b);
    // C: the pure draft, after all of that.
    const c = newgame.runDraft(CHOICE, 1, { binding: { content: CONTENT, games: reference() } });
    expect(second.worldHash).toBe(first.worldHash);
    expect(loop.worldHash(c.built.world)).toBe(first.worldHash);
    expect(second.seatTeamId).toBe(first.seatTeamId);
    expect(second.coach.personId).toBe(first.coach.personId);
    expect(newgame.rebuildMismatch(first.recipe, second)).toBeNull();
  });

  it('refuses a rebuild that lands on another world, and lets old saves without a hash through', async () => {
    const a = newgame.inlineClient({ binding: { content: CONTENT, games: reference() } });
    await a.run({ ...CHOICE, historySeasons: 1 }, 0, () => {});
    const s = await startHash(a);
    expect(newgame.rebuildMismatch(s.recipe, s)).toBeNull();
    expect(newgame.rebuildMismatch({ ...s.recipe, worldHash: '0000000000000000' }, s)).toMatch(/not the one this career started in/);
    const { worldHash: _drop, ...old } = s.recipe;
    expect(newgame.rebuildMismatch(old, s)).toBeNull();
  });
});

describe('the worker protocol', { timeout: 300_000 }, () => {
  it('crosses a structured-clone boundary and revives the same world', async () => {
    // A worker pair in one thread: each message is structured-cloned, as postMessage does.
    const spawn = (): newgame.WorkerLike => {
      const inside: { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null } = { postMessage: () => {}, onmessage: null };
      const outside: newgame.WorkerLike = {
        onmessage: null,
        postMessage: (m) => queueMicrotask(() => inside.onmessage?.({ data: structuredClone(m) })),
        terminate: () => { inside.onmessage = null; },
      };
      inside.postMessage = (m) => queueMicrotask(() => outside.onmessage?.({ data: structuredClone(m) }));
      newgame.serveWorker(inside, { binding: { content: CONTENT, games: season.historyGamePort({ resolver: 'reference' }) } });
      return outside;
    };
    const client = newgame.workerClient(spawn);
    const seen: newgame.Progress[] = [];
    const r = await client.run({ ...CHOICE, historySeasons: 1 }, 0, (p) => seen.push(p));
    expect(seen.filter((p) => p.seedStep === r.seedStep && p.week === -1).map((p) => p.done)).toEqual([1]);
    expect(r.seasonsRun).toBe(1);
    const started = await client.start({ ...career.coach.choicesFromOrigin('college_player_staying_on', 'college', 7), name: { first: 'Pat', last: 'Doe' } }, 'career-1');
    expect(started.ok).toBe(true);
    // The revived career world holds him (placed at the start); the start keeps the history's hash.
    if (started.ok) {
      expect(started.world.userPersonId).toBe(started.start.coach.personId);
      expect(started.world.people.get(started.start.coach.personId)?.origin).toBe('user');
      expect(turnover.userJobsOf(started.world).held.length).toBe(started.start.firstJobChairs?.length);
    }
    // A cancel rejects what was pending and leaves a fresh worker that answers.
    const pending = client.run(CHOICE, 0, () => {});
    client.cancel();
    await expect(pending).rejects.toThrow(/cancelled/);
    expect((await client.choices(2026)).at(-1)!.seasons).toBe(157);
  });
});

describe('every ladder start on a short history (X10 dating rule)', () => {
  // Founding people have no past (X10.2.2), so written years before the first season carry no mentors;
  // every preset must still start, with no hunting for a creation seed that validates.
  for (const historySeasons of [0, 2]) {
    it(`every preset starts after ${historySeasons} history seasons`, () => {
      const d = newgame.runDraft({ ...CHOICE, historySeasons }, 0, { binding: { content: CONTENT, games: season.historyGamePort({ resolver: 'reference' }) } });
      for (const p of career.coach.PRESETS) {
        const team = d.built.world.teams.find((t) => turnover.levelOfTeam(d.built.world, t.id) === p.level)!.id;
        const cw = newgame.creationWorld(d.built.world, CHOICE.careerStartYear);
        for (let seed = 1; seed <= 30; seed++) {
          const r = career.coach.createCoach({ ...career.coach.choicesFromPreset(p, seed, team, false), name: { first: 'Lee', last: 'Roe' } }, cw, newgame.coachRules(), stream(seedFromHex(CHOICE.seedHex), 'career.coach_creation', [seed]), 99_999);
          expect(r.ok, `${p.id} seed ${seed} at ${historySeasons}: ${r.ok ? '' : JSON.stringify(r.problems)}`).toBe(true);
          if (r.ok && historySeasons === 0) expect(r.coach.mentors).toEqual([]);
        }
      }
      // And the whole start on this world: the head coach preset is seated in its chair.
      const head = career.coach.PRESETS.find((p) => p.start === 'head_coach')!;
      const team = d.built.world.teams.find((t) => turnover.levelOfTeam(d.built.world, t.id) === head.level)!.id;
      const r = newgame.startCareer(d, { ...career.coach.choicesFromPreset(head, 11, team, false), name: { first: 'Lee', last: 'Roe' } }, 'short-head');
      expect(r.ok, JSON.stringify(r).slice(0, 300)).toBe(true);
      if (r.ok) expect(r.start.seatTeamId).toBe(team);
    }, 600_000);
  }
});

