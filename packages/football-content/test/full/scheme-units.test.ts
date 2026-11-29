// Each team's personnel groupings and defensive packages from its coaches' systems (scheme-units.ts).
import { describe, expect, it } from 'vitest';
import { stream } from '@gm/engine-core';
import { computeStatus } from '@gm/schema';
import { full } from '../../src/index.ts';

const SEED = { hi: 0x12345678, lo: 0x9abcdef0 };
const s = (i: number) => stream(SEED, 'test.scheme', [i]);

describe('scheme units', () => {
  it('every fact row parses and its stored status is the one computed from its sources', () => {
    expect(full.SCHEME_UNIT_FACTS.length).toBe(13);
    for (const r of full.SCHEME_UNIT_FACTS) expect(r.status, r.id).toBe(computeStatus(r));
  });

  it('the three offensive pools split the 96 charted team-seasons; SF and MIA run the fullback pool', () => {
    expect(full.PERSONNEL_PROFILES.length).toBe(96);
    const fb = full.offensePool('fullback'), te = full.offensePool('tight_end'), sp = full.offensePool('spread');
    expect(fb.length + te.length + sp.length).toBe(96);
    expect(fb.filter((p) => p.team === 'SF').length).toBe(3);
    expect(fb.some((p) => p.team === 'MIA')).toBe(true);
    const mean11 = (ps: readonly full.PersonnelProfile[]) => ps.reduce((a, p) => a + (p.offense['11'] ?? 0), 0) / ps.length;
    expect(mean11(sp)).toBeGreaterThan(mean11(te));
    expect(full.offensePool('flexbone')).toEqual([]);
  });

  it('a pro caller gets a real team-season: 11 is the base, every unit used at least a snap a game', () => {
    for (let i = 0; i < 40; i++) {
      const u = full.offenseUnits('family.off.pro-passing', 'pro', s(i));
      expect(u.groupings[0]!.personnel).toBe('11');
      for (const g of u.groupings) expect(g.share).toBeGreaterThanOrEqual(full.UNIT_FLOOR - 1e-4);
      expect(u.profile).toMatch(/^[A-Z]{2,3} 20(22|23|24)$/);
    }
    // Wide zone fullback offenses all carry a two-back package.
    for (let i = 0; i < 20; i++) expect(full.offenseUnits('family.off.wide-zone-play-action', 'pro', s(i)).groupings.some((g) => g.personnel[0] === '2')).toBe(true);
  });

  it('college turns the profile lighter: four-receiver sets up, heavy sets down, total kept', () => {
    const p = { '11': 0.6, '12': 0.2, '21': 0.1, '10': 0.01, '13': 0.04 };
    const c = full.collegeOffense(p);
    expect(c['10']).toBeCloseTo(0.0317, 3);
    expect(c['21']).toBeCloseTo(0.058, 3);
    expect(Object.values(c).reduce((a, b) => a + b, 0)).toBeCloseTo(0.95, 6);
    expect(full.offenseUnits('family.off.triple-option', 'college', s(1)).groupings).toEqual([{ personnel: '30', share: 1 }]);
  });

  it('defensive fronts follow the family; pressure man draws both fronts; nickel is the most used package', () => {
    expect(full.defenseUnits('family.def.odd-front', s(1)).front).toBe('odd');
    expect(full.defenseUnits('family.def.four-down-one-high', s(1)).front).toBe('four');
    expect(full.defenseUnits('family.def.two-high-split-field', s(1)).front).toBe('nickel_base');
    expect(full.defenseUnits('family.def.three-safety', s(1)).front).toBe('three_safety');
    const fronts = new Set(Array.from({ length: 30 }, (_, i) => full.defenseUnits('family.def.pressure-man', s(i)).front));
    expect([...fronts].sort()).toEqual(['four', 'odd']);
    let nickelTop = 0;
    for (let i = 0; i < 40; i++) if (full.defenseUnits('family.def.odd-front', s(i)).packages[0]!.pkg === 'nickel') nickelTop++;
    expect(nickelTop).toBeGreaterThan(36);
  });
});
