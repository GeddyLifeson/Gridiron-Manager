// Staff-run games lost by about 25 points (full-app test 2026-11-30: 7-70, 61-0): the opening chart matched only the
// player catalogue's position codes (OT, EDGE, S) while world players carry game-day codes (T, DE, FS, SS), so centers
// played tackle, corners played safety and tackles played end; and every no-past player tied on service, so the
// starters were the lowest person ids. The chart now reads both spellings and ranks by the staff's observed grades.
import { describe, it, expect } from 'vitest';
import { depth } from '@gm/league';
import { generation, loop, turnover } from '@gm/world';
import { seatChart } from '../../src/play/index.ts';
import { teamUnits, staffRank } from '../../src/play/team-depth.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

function noPastWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({ seedHex: '00000000beef0002', size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

describe('opening chart on a world club', () => {
  it('puts tackles at tackle, ends at end, safeties at safety, and the staff\'s best at quarterback', () => {
    const w = noPastWorld();
    const seat = w.teams.find((t) => turnover.levelOfTeam(w, t.id) === 'pro')!.id;
    const defs = teamUnits(w, seat).defs;
    const c = seatChart(w, seat);
    const pos = (id: number | undefined) => (id === undefined ? '' : w.people.get(id)!.playing!.position);
    const off = defs.find((d) => d.unitId.startsWith('off:') && d.base === undefined)!;
    const offLists = depth.resolveUnit(c, defs, off.unitId).lists;
    expect(pos(offLists.LT![0])).toBe('T');
    expect(pos(offLists.RT![0])).toBe('T');
    expect(['C', 'G']).toContain(pos(offLists.C![0]));
    const def = defs.find((d) => d.unitId.startsWith('def:') && d.base === undefined)!;
    const defLists = depth.resolveUnit(c, defs, def.unitId).lists;
    for (const job of ['FS', 'SS']) if (defLists[job]) expect(['FS', 'SS'], job).toContain(pos(defLists[job]![0]));
    // An odd front's left end plays inside (seat-depth ODD_SLOT), so he is tackle-sized.
    const odd = def.jobs.some((x) => x.job === 'NT');
    for (const job of ['LDE', 'RDE']) if (defLists[job]) expect(odd && job === 'LDE' ? ['DT', 'NT'] : ['DE', 'OLB'], job).toContain(pos(defLists[job]![0]));
    // The starting quarterback is the one the staff grade highest.
    const rank = staffRank(w, seat);
    const qbs = (w.rosters.get(seat) ?? []).filter((id) => pos(id) === 'QB');
    const best = qbs.reduce((a, b) => (rank(b) > rank(a) ? b : a));
    expect(offLists.QB![0]).toBe(best);
  }, 120_000);
});
