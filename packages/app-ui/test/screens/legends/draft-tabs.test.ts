// Marlon 2026-11-30: on the history screen every tab but Page sat on "Loading the record." The draft adapter
// (app-services newgame/legends.ts) never filled the chronicle, eras, tree, rivalry or record tabs, so the
// screen's waiting line never went away. This plays a short real past and opens every tab over it: each one
// draws its view (never the waiting line) and, once the world parts are built, opens near-instantly.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { legends as legendsModels, newgame, play } from '@gm/app-services';
import { filmSeries } from '../../../src/app-root/sources/league.ts';
import { season } from '@gm/world';
import { LegendsScreen, LEGENDS_TABS, lt, type LegendsData } from '../../../src/screens/legends/index.ts';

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

describe('history tabs over a played past (Marlon 2026-11-30: stuck on "Loading the record.")', { timeout: 300_000 }, () => {
  const d = newgame.runDraft({ seedHex: '00000000000a11ce', size: 'small', historySeasons: 3, careerStartYear: 2026 }, 0, {
    binding: { content: trimmed(4, 4), games: season.historyGamePort({ resolver: 'reference' }) },
  });
  const w = d.built.world;

  it('fills every tab from what the run kept', () => {
    const x = newgame.draftLegends(w, {});
    // Chronicle: the newest season, with its title.
    expect(x.chronicle!.seasonYear).toBe(w.seasons.at(-1)!.seasonYear);
    expect(x.chronicle!.sections.flatMap((s) => s.entries).some((e) => e.type === 'title_won')).toBe(true);
    // Eras: season lines count, so teams carry real won-lost records that match the run's season summaries.
    const teams = x.eras!.blocks.flatMap((b) => b.teams);
    expect(teams.length).toBeGreaterThan(0);
    const games = teams.reduce((n, t) => n + t.wins + t.losses + t.ties, 0);
    const pro = w.competitions.find((c) => c.level === 'pro')!;
    const want = w.seasons.reduce((n, s) => n + Object.entries(s.records).filter(([id]) => w.teams.find((t) => t.id === Number(id))?.competitionId === pro.id)
      .reduce((k, [, r]) => k + r.wins + r.losses + r.ties, 0), 0);
    expect(games).toBe(want);
    expect(teams.reduce((n, t) => n + t.titles, 0)).toBeGreaterThan(0);
    // Tree: rooted at a real head coach of the run, with his staff below him.
    expect(w.staffSeasons.some((s) => s.headCoachId === x.tree!.rootId)).toBe(true);
    expect(x.tree!.nodes.length).toBeGreaterThan(0);
    expect(x.names[`person:${x.tree!.rootId}`]).toBeTruthy();
    // Rivalry: a real rival pair; no game rows in the run, so no series page.
    const a = w.teams.find((t) => t.id === x.rivalry!.teamA)!;
    expect(a.rivalTeamIds).toContain(x.rivalry!.teamB);
    // Records: the run's own books, with marks.
    expect(x.records!.lists.some((l) => l.thisWorld.length > 0)).toBe(true);
    // No cut on the season lists (masterclaude: no caps): every pro team season with a win is listed.
    const proSeasons = w.seasons.reduce((n, s) => n + Object.entries(s.records).filter(([id, r]) => r.wins > 0 && w.teams.find((t) => t.id === Number(id))?.competitionId === pro.id).length, 0);
    expect(x.records!.lists.find((l) => l.categoryId === 'team_wins_season')!.thisWorld.length).toBe(proSeasons);
    // A person page roots the tree at that person; a team page reads that team's competition.
    const college = w.teams.find((t) => t.competitionId !== pro.id)!;
    expect(newgame.draftLegends(w, { link: { kind: 'team', id: college.id } }).eras!.competitionId).toBe(college.competitionId);
    expect(newgame.draftLegends(w, { link: { kind: 'person', id: x.tree!.nodes[0]!.personId } }).tree!.rootId).toBe(x.tree!.nodes[0]!.personId);
  });

  it('draws every tab, never the waiting line, and opens each tab near-instantly', () => {
    const index = newgame.draftSearchIndex(w);
    newgame.draftLegends(w, {}, index); // builds the world parts once
    const waiting = lt('legends.waiting');
    for (const tab of LEGENDS_TABS) {
      const link = tab === 'page' ? { kind: 'team' as const, id: w.teams[0]!.id } : undefined;
      const t0 = performance.now();
      const data = newgame.draftLegends(w, { ...(link ? { link } : {}), ...(tab === 'search' ? { search: '' } : {}) }, index) as unknown as LegendsData;
      const html = renderToStaticMarkup(createElement(LegendsScreen, { tab, data, onTab: () => {}, onOpen: () => {}, onSearch: () => {} }));
      const ms = performance.now() - t0;
      expect(html, tab).not.toContain(waiting);
      expect(html, tab).not.toMatch(/legends\.(rec|role|rivalry)\./);
      expect(ms, tab).toBeLessThan(250);
    }
  });

  it('builds the rivalry series from the save film catalogue, every game of the pair (film ruling 2026-11-30)', async () => {
    const cat = new play.FilmCatalogue(play.memoryShelf());
    cat.add(d.film);
    await cat.flush();
    let redrawn!: () => void;
    const done = new Promise<void>((r) => { redrawn = r; });
    const series = filmSeries(cat, () => redrawn());
    const reading = newgame.draftLegends(w, { series: series.of });
    expect(reading.rivalry!.source).toBe('reading');
    const html0 = renderToStaticMarkup(createElement(LegendsScreen, { tab: 'rivalry', data: reading as unknown as LegendsData, onTab: () => {}, onOpen: () => {} }));
    expect(html0).toContain('data-source="reading"');
    await done;
    const x = newgame.draftLegends(w, { series: series.of });
    const { teamA, teamB } = x.rivalry!;
    const want = d.film.filter((g) => (g.teamIds[0] === teamA && g.teamIds[1] === teamB) || (g.teamIds[0] === teamB && g.teamIds[1] === teamA));
    expect(want.length).toBeGreaterThan(0);
    const p = x.rivalry!.page!;
    expect(p.winsA + p.winsB + p.ties).toBe(want.length);
    const aWins = want.filter((g) => (g.teamIds[0] === teamA ? g.score[0] > g.score[1] : g.score[1] > g.score[0])).length;
    expect(p.winsA).toBe(aWins);
    expect(p.coaches.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(createElement(LegendsScreen, { tab: 'rivalry', data: x as unknown as LegendsData, onTab: () => {}, onOpen: () => {} }));
    expect(html).toContain('data-view="rivalry"');
    expect(html).not.toContain('data-source=');
  });

  it('a team page with no rival says so for that team, never another pair', () => {
    const lone = { ...w, teams: w.teams.map((t, i) => (i === 0 ? { ...t, rivalTeamIds: [] } : t)) } as typeof w;
    const x = newgame.draftLegends(lone, { link: { kind: 'team', id: lone.teams[0]!.id } });
    expect(x.rivalry!.exists).toBe(false);
    expect(x.rivalry!.teamA).toBe(lone.teams[0]!.id);
  });
});

describe('era season rows: the season line is the record, game rows count only without one', () => {
  it('a season line of 12-4 is not undercut by the one title game left after compaction', () => {
    const row = (id: number, type: string, payload: Record<string, unknown>, teamId: number | null) => ({
      id, type, when: { date: { seasonYear: 2030, dayIndex: 120 }, period: null, clockTenths: null }, competitionId: 1, where: { teamId, venueId: null },
      actors: [], subjects: [], payload, witnesses: { kind: 'public' }, causeId: null, notability: 50, tier: 3, source: 'test',
    });
    const rows = [
      row(1, 'team_season_finished', { wins: 12, losses: 4, ties: 0 }, 1),
      row(2, 'game_result', { homeTeamId: 1, awayTeamId: 2, homeScore: 30, awayScore: 10 }, 1),
    ] as unknown as Parameters<typeof legendsModels.teamSeasonRows>[0]['rows'];
    const out = legendsModels.teamSeasonRows({ rows, firstSeason: 2030, lastSeason: 2030 });
    expect(out.find((r) => r.teamId === 1)).toMatchObject({ wins: 12, losses: 4, ties: 0 });
    expect(out.find((r) => r.teamId === 2)).toMatchObject({ wins: 0, losses: 1, ties: 0 });
  });
});
