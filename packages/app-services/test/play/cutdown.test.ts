// M6.4 cutdown on the user's club (M6 "Who decides", L5.2.1, M3.6.2): with final say his board is the
// decision; delegated, the personnel man's stands; without it each difference is a request drawn against
// the voice chance; a request that would break the position minimums is refused before anyone weighs it.
import { describe, it, expect } from 'vitest';
import { stream } from '@gm/engine-core';
import { personnel } from '@gm/league';
import { generation, loop, turnover } from '@gm/world';
import { defaultKeep, resolveCutdown, STREAM_CUTDOWN_VOICE, type CutdownInput, type CutdownVoice } from '../../src/play/cutdown.ts';
import { bindSystems, healthBinding, medicalFallbacks, withUserCutdown } from '../../src/newgame/binding.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

// Ten players, best first: QBs 1-3, WRs 4-10. Keep 6, at least 2 QBs and 3 WRs.
const POS: Record<number, string> = { 1: 'QB', 2: 'QB', 3: 'QB', 4: 'WR', 5: 'WR', 6: 'WR', 7: 'WR', 8: 'WR', 9: 'WR', 10: 'WR' };
const input = (gmKeep: number[] | null = null): CutdownInput => ({
  roster: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], limit: 6, minByPosition: { QB: 2, WR: 3 }, positionOf: (id) => POS[id]!, gmKeep,
});
const SEED = { hi: 1, lo: 2 };
const voice = (authority: CutdownVoice['authority'], relationship = 0.5): CutdownVoice => ({ authority, relationship, seed: SEED, season: 2026 });

describe('user cutdown', () => {
  it('without orders the general manager board stands; the default board keeps minimums then the best', () => {
    expect(defaultKeep(input())).toEqual([1, 2, 3, 4, 5, 6]);
    expect(resolveCutdown(input([1, 2, 4, 5, 6, 7]), null, voice('decide')).keep).toEqual([1, 2, 4, 5, 6, 7]);
  });

  it('with final say a keep pushes out the lowest kept player above his position minimum', () => {
    const r = resolveCutdown(input(), { teamId: 1, requests: [{ personId: 9, ask: 'keep', strength: 'insist' }] }, voice('decide'));
    expect(r.keep).toEqual([1, 2, 3, 4, 5, 9]);
    expect(r.outcomes[0]).toMatchObject({ granted: true, reason: 'final_say', standing: 0 });
  });

  it('a release at a position minimum brings in the best cut player at that position', () => {
    const r = resolveCutdown(input([1, 2, 4, 5, 6, 7]), { teamId: 1, requests: [{ personId: 2, ask: 'release', strength: 'recommend' }] }, voice('decide'));
    expect(r.keep).toEqual([1, 3, 4, 5, 6, 7]);
  });

  it('delegated, the personnel man decides; agreeing requests are noted as agreed', () => {
    const r = resolveCutdown(input(), { teamId: 1, requests: [{ personId: 9, ask: 'keep', strength: 'insist' }, { personId: 1, ask: 'keep', strength: 'mention' }] }, voice('delegated'));
    expect(r.keep).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.outcomes.map((o) => o.reason)).toEqual(['delegated', 'department_agrees']);
  });

  it('without final say a request is granted exactly when its voice draw lands, and insisting spends standing', () => {
    const v = voice('advise', 0.8);
    const r = resolveCutdown(input(), { teamId: 1, requests: [{ personId: 9, ask: 'keep', strength: 'insist' }] }, v);
    const p = personnel.voiceChance('insist', { relationship: 0.8, finalSay: false, departmentAgrees: false, legal: true });
    const lands = stream(SEED, STREAM_CUTDOWN_VOICE, [2026, 9]).chance(p);
    expect(r.outcomes[0]!.granted).toBe(lands);
    expect(r.outcomes[0]!.reason).toBe(lands ? 'persuaded' : 'overruled');
    expect(r.outcomes[0]!.standing).toBe(personnel.standingChange('insist', false, 'pending'));
    expect(r.keep.includes(9)).toBe(lands);
  });

  it('the user cutdown applies only to his own club through the policy', () => {
    const gm: turnover.RosterPolicy = { cutdown: (_pc, _t, roster, limit) => roster.slice(0, limit) };
    const seen: number[] = [];
    const p = withUserCutdown(gm, () => ({ orders: { teamId: 7, requests: [{ personId: 9, ask: 'keep', strength: 'insist' }] }, voice: { authority: 'decide', relationship: 0.5 }, onResolved: (r) => seen.push(r.keep.length) }));
    const world = { seed: SEED, people: new Map(Object.entries(POS).map(([id, pos]) => [Number(id), { playing: { position: pos } }])) } as unknown as loop.LiveWorld;
    const pc = { world, season: 2026 } as unknown as turnover.PolicyContext;
    const roster = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(p.cutdown!(pc, 3, roster, 6, {})).toEqual([1, 2, 3, 4, 5, 6]);
    expect(p.cutdown!(pc, 7, roster, 6, { QB: 2, WR: 3 })).toContain(9);
    expect(seen).toEqual([6]);
  });
});

describe('health in a career', () => {
  it('binds the D11 health step with the living world and reads the injury catalogue', () => {
    const app = appWorldContent();
    const setup = generation.createSetup({
      seedHex: '00000000c0ffee02', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026,
    });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
    const games: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });
    const career = bindSystems(world, { games, livingWorld: true });
    const draft = bindSystems(world, { games });
    expect(loop.unboundSteps(career.systems).map((u) => u.step)).not.toContain('health');
    expect(loop.unboundSteps(draft.systems).map((u) => u.step)).toContain('health');
    expect(healthBinding(app).catalogue.size).toBeGreaterThan(0);
    // The medical.* rule keys come from the league files (facts/medical-rules.json). Still unsourced and read
    // from the fallback table: the concussion protocol's form at both levels, and college report days (no
    // NCAA-wide football report exists; conferences set their own).
    expect(medicalFallbacks(app)).toEqual({ pro: ['medical.concussion_protocol'], college: ['medical.concussion_protocol', 'medical.report_practice_days'] });
  });
});

describe('camp plan in a career', () => {
  it('the staff calendar passes the pro camp rules read from the CBA-sourced keys', async () => {
    const { campPlanView, keptCampBreaches } = await import('../../src/play/camp.ts');
    const v = campPlanView('pro');
    expect(v.keysRead).toEqual(expect.arrayContaining(['work.camp_padded_runs_max', 'work.camp_facility_hours_max', 'work.camp_days_off_min_short_preseason']));
    expect(v.warnings).toEqual([]);
    expect(v.counters.padded).toBeLessThanOrEqual(16);
    // A plan with pads on day 2 (inside acclimation) warns, and keeping it files a work-rules row.
    const days = v.plan.days.map((d, i) => (i === 1 ? { ...d, type: 'padded' as const } : d));
    const bad = campPlanView('pro', { days });
    expect(bad.warnings.map((w) => w.rule)).toContain('pads_in_acclimation');
    expect(keptCampBreaches(bad).every((r) => r.classId === 'work_rules_practice')).toBe(true);
  });
});
