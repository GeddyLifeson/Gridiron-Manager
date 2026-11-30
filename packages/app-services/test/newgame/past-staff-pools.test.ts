// Marlon 2026-11-30: a small world with a 2-season played past failed its checks twice with "population pool
// staff_pool:pos:<chair> is empty" for eight off-ladder chairs, and the past was played twice for nothing.
// Those pools hold people between jobs in one chair: they drain whenever the chairs refill (OL-03), while every
// chair stays held. The past as the app binds it (every living-world system, PR 611), small and standard,
// several lengths and seeds: no staff pool failure, every off-ladder seat held, and the pools did drain.
import { describe, expect, it } from 'vitest';
import { loop, turnover } from '@gm/world';
import { newgame } from '../../src/index.ts';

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

const CONTENT = trimmed(6, 6);
const staffPoolFailures = (f: readonly string[]) => f.filter((x) => x.includes(turnover.STAFF_POOL_PREFIX));

describe('the played past keeps its off-ladder chairs and does not fail on drained staff pools', { timeout: 900_000 }, () => {
  const runs: { label: string; d: newgame.Draft }[] = [];
  for (const size of ['small', 'standard'] as const) {
    for (const historySeasons of [2, 3]) {
      for (const seedHex of ['00000000000a11ce', '0000000000c0ffee']) {
        runs.push({ label: `${size} ${historySeasons} ${seedHex}`, d: newgame.runDraft({ seedHex, size, historySeasons, careerStartYear: 2026 }, 0, { binding: { content: CONTENT } }) });
      }
    }
  }

  it('runs every living-world system, off-ladder turnover included', () => {
    for (const r of runs) {
      expect(r.d.built.report.unbound).toEqual([]);
      expect(r.d.built.world.systemState.has(turnover.OFF_LADDER_STATE)).toBe(true);
    }
  });

  it('drains the per-chair staff pools (the case that failed) while every off-ladder seat stays held', () => {
    const drained = runs.filter((r) => Object.entries(r.d.built.world.seasons.at(-1)!.pools).some(([n, size]) => n.startsWith(turnover.STAFF_POOL_PREFIX) && size === 0));
    expect(drained.length).toBeGreaterThan(0);
    for (const r of runs) {
      const w = r.d.built.world;
      const open = [...w.offLadder.values()].filter((s) => loop.isActive(w, s.teamId) && s.holderPersonId === null);
      expect(open.map((s) => `${r.label}: seat ${s.seatId} ${s.positionId}`)).toEqual([]);
    }
  });

  it('never fails or redoes the past because a staff pool is empty', () => {
    const bad = runs.flatMap((r) => [...staffPoolFailures(r.d.built.firstTryFailures), ...staffPoolFailures(r.d.built.validation.failures)].map((f) => `${r.label}: ${f}`));
    expect(bad).toEqual([]);
  });
});
