// The cutdown screen's read model (M6.4, L5.2.1) over a generated world: the seat club's roster against the
// league limit, the staff's observed grade only (MA-48, none for unwatched players), the authority from the
// club's roster-say record, filed requests and the last cut's outcomes; commands reach the desk.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { newgame, play } from '../../src/index.ts';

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

const proLeagueRules = JSON.parse(readFileSync(new URL('../../../rules-data/data/league/proleague_2026.json', import.meta.url), 'utf8')) as { values: { key: string; value: unknown }[] };

describe('cutdown read model', () => {
  const d = newgame.runDraft({ seedHex: '00000000000c07d0', size: 'small', historySeasons: 0, careerStartYear: 2026 }, 0, { binding: { content: trimmed(4, 4) } });
  const w = d.built.world;
  const teamId = [...w.rosters].sort((x, y) => x[0] - y[0]).find(([, r]) => r.length > 0)![0];
  const seat = { world: w, teamId, userPersonId: null, level: 'pro' as const, leagueRules: proLeagueRules };

  it('lists the roster against the limit with no grade for players nobody watched', () => {
    const v = play.cutdownView(seat, new play.CutdownDesk(), new play.ScoutingDesk());
    const roster = w.rosters.get(teamId)!;
    expect(v.limit).toBe(53);
    expect(v.count).toBe(v.lines.length);
    expect(v.toCut).toBe(Math.max(0, v.count - 53));
    expect(v.lines.length).toBeGreaterThan(0);
    for (const l of v.lines) expect(roster).toContain(l.personId);
    expect(v.lines.every((l) => l.grade.state === 'unwatched')).toBe(true);
    // No true rating leaves the read model (MA-48): nothing but the observed fields.
    expect(Object.keys(v.lines[0]!).sort()).toEqual(['age', 'grade', 'last', 'name', 'personId', 'position', 'request']);
    // The user holds no job on this club: he advises whoever holds the roster field.
    expect(v.authority).toBe('advise');
    expect(v.mayDelegate).toBe(false);
  });

  it('commands file, withdraw and clear requests, and the view shows them', () => {
    const desk = new play.CutdownDesk();
    const id = play.cutdownView(seat, desk, new play.ScoutingDesk()).lines[0]!.personId;
    expect(play.applyCutdownCommand(desk, teamId, { kind: 'request', personId: id, ask: 'keep', strength: 'insist' })).toBe(true);
    let v = play.cutdownView(seat, desk, new play.ScoutingDesk());
    expect(v.lines.find((l) => l.personId === id)!.request).toEqual({ ask: 'keep', strength: 'insist' });
    expect(v.insists).toBe(1);
    expect(play.applyCutdownCommand(desk, teamId, { kind: 'request', personId: id, ask: 'release', strength: 'bogus' as never })).toBe(false);
    play.applyCutdownCommand(desk, teamId, { kind: 'withdraw', personId: id });
    v = play.cutdownView(seat, desk, new play.ScoutingDesk());
    expect(v.lines.every((l) => l.request === null)).toBe(true);
  });

  it('a graded player shows the staff band mean, low, high and looks', () => {
    expect(play.cutdownGrade(new play.ScoutingDesk(), 1)).toEqual({ state: 'unwatched' });
    const est = (mean: number, n: number) => ({ mean, variance: 0, noiseVariance: 0, evidenceCount: n });
    const scouting = play.ScoutingDesk.restore({ version: 1, sessions: 2, beliefs: { '1': { speed: est(60, 8), strength: est(70, 3) } as never } });
    const g = play.cutdownGrade(scouting, 1);
    expect(g.state).toBe('graded');
    if (g.state === 'graded') { expect(g.mean).toBe(65); expect(g.looks).toBe(3); expect(g.low).toBeLessThanOrEqual(65); expect(g.high).toBeGreaterThanOrEqual(65); }
  });
});
