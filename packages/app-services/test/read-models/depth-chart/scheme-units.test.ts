// A team's depth chart units from its callers' systems (units.ts schemeUnitDefs).
import { describe, expect, it } from 'vitest';
import { depth } from '@gm/league';
import type { full } from '@gm/football-content';
import { schemeUnitDefs, personnelJobs } from '../../../src/read-models/depth-chart/index.ts';

const off = (groupings: [string, number][]): full.OffenseUnits => ({ groupings: groupings.map(([personnel, share]) => ({ personnel, share })), profile: 'X 2023', basis: [] });
const def = (front: full.FrontShape, pk: [full.DefensePackage, number][]): full.DefenseUnits => ({ front, packages: pk.map(([p, share]) => ({ pkg: p, share })), profile: 'X 2023', basis: [] });
const ALL: [full.DefensePackage, number][] = [['nickel', 0.64], ['base', 0.24], ['dime', 0.11]];

describe('scheme unit defs', () => {
  it('a fullback offense gets 21 and 22 packages over its 11 base, each package listing what it swaps', () => {
    const t = schemeUnitDefs(off([['11', 0.43], ['21', 0.35], ['12', 0.12], ['22', 0.07]]), def('four', ALL));
    const ids = t.defs.map((d) => d.unitId);
    expect(ids.filter((x) => x.startsWith('off:'))).toEqual(['off:11', 'off:21', 'off:12', 'off:22']);
    const p22 = depth.unitDef(t.defs, 'off:22');
    expect(p22.base).toBe('off:11');
    expect(p22.jobs.filter((j) => j.mapsTo !== undefined).map((j) => `${j.job}>${j.mapsTo}`)).toEqual(['FB>Z', 'F>SLOT']);
    expect(t.usage['off:21']).toBe(0.35);
    for (const d of t.defs) expect(d.jobs.length, d.unitId).toBe(11);
  });

  it('each front gets its own base and packages', () => {
    const odd = schemeUnitDefs(off([['11', 1]]), def('odd', ALL));
    expect(depth.unitDef(odd.defs, 'def:base').jobs.map((j) => j.job)).toContain('NT');
    expect(depth.unitDef(odd.defs, 'def:base').jobs.filter((j) => j.group === 'lb').length).toBe(4);
    const nb = schemeUnitDefs(off([['11', 1]]), def('nickel_base', ALL));
    expect(depth.unitDef(nb.defs, 'def:nickel').base).toBeUndefined();
    expect(depth.unitDef(nb.defs, 'def:base').base).toBe('def:nickel');
    const t335 = schemeUnitDefs(off([['11', 1]]), def('three_safety', [['nickel', 0.8], ['base', 0.2]]));
    expect(depth.unitDef(t335.defs, 'def:nickel').jobs.filter((j) => j.group === 'db').length).toBe(6 - 1);
    expect(t335.defs.some((d) => d.unitId === 'def:dime')).toBe(false);
    for (const t of [odd, nb, t335]) {
      expect(t.defs.filter((d) => depth.unitSide(d.unitId) === 'st').length).toBe(6);
      for (const d of t.defs) expect(new Set(d.jobs.map((j) => j.job)).size, d.unitId).toBe(11);
    }
  });

  it('personnel jobs match the code', () => {
    const j = personnelJobs('30');
    expect(j.filter((x) => x.group === 'rb').length).toBe(3);
    expect(j.filter((x) => x.group === 'wr').length).toBe(2);
    expect(personnelJobs('10').filter((x) => x.group === 'wr').length).toBe(4);
  });
});
