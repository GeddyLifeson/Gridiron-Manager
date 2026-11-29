// Medical, sports science and analytics staff as people (career-realism gap 5).
import { describe, expect, it } from 'vitest';
import { FactFile, computeStatus, type TraitBlock } from '@gm/schema';
import {
  P, analyticsRead, answerPress, applyPressure, clinicianProfile, describe as describeRecord, emptyRecord, loadRead, medicalStaffOf,
  objectionChance, openCase, physicianState, recordClearance, recordPress, roleOfPosition, vacantProfile, yieldChance,
  type ClinicianProfile, type MedicalCase,
} from '../../src/medical/index.ts';
import { CATALOGUE, PRO, injury, readJson, staff, streams } from './helpers.ts';

const traits = (facets: Record<string, number>, values: Record<string, number> = {}): TraitBlock => ({ facets, values, goals: [], schemaVersion: 1, source: 'generated' });
const person = (over: Partial<ClinicianProfile> = {}): ClinicianProfile => ({ ...vacantProfile('team_physician'), personId: 7, ...over });
function open(typeId: string, seed = 1): MedicalCase {
  const c = openCase(injury(typeId), { catalogue: CATALOGUE, staff: staff(), rules: PRO, toughness: 0.5, priorConcussionDays: [], evaluationMissed: false }, streams(seed));
  if (!c) throw new Error('no case');
  return c;
}

describe('clinicians: profiles', () => {
  it('chairs map to catalogue positions and back', () => {
    expect(roleOfPosition('pos:team_physician')).toBe('team_physician');
    expect(roleOfPosition('pos:head_coach')).toBeNull();
    const cat = readJson('packages/career/src/positions/catalogue.json') as { jobs: { positionId: string; levels: string[]; userHoldable: boolean }[] };
    for (const role of ['head_athletic_trainer', 'team_physician', 'sports_science_director', 'analytics_director']) {
      const rows = cat.jobs.filter((j) => j.positionId === `pos:${role}`);
      expect(rows.flatMap((r) => r.levels).sort()).toEqual(['college', 'pro']);
      expect(rows.every((r) => !r.userHoldable)).toBe(true);
    }
  });
  it('the same person always draws the same profile; people differ', () => {
    const a = clinicianProfile(1, 'team_physician', null, streams(5)(['c', 1]));
    expect(clinicianProfile(1, 'team_physician', null, streams(5)(['c', 1]))).toEqual(a);
    const many = Array.from({ length: 200 }, (_, i) => clinicianProfile(i, 'team_physician', null, streams(5)(['c', i])));
    const acc = many.map((p) => p.accuracy);
    const mean = acc.reduce((x, y) => x + y, 0) / acc.length;
    expect(Math.abs(mean - P('clinic.accuracyMean'))).toBeLessThan(0.05);
    expect(Math.max(...acc) - Math.min(...acc)).toBeGreaterThan(0.3);
  });
  it('traits lean the profile: risk takers are less cautious, candid rule-keepers more independent', () => {
    const avg = (t: TraitBlock, k: 'caution' | 'independence') => {
      let sum = 0;
      for (let i = 0; i < 300; i++) sum += clinicianProfile(i, 'team_physician', t, streams(3)(['c', i]))[k];
      return sum / 300;
    };
    expect(avg(traits({ risk_tolerance: 95 }), 'caution')).toBeLessThan(avg(traits({ risk_tolerance: 5 }), 'caution'));
    expect(avg(traits({ candor: 95, rule_respect: 95 }, { independence: 95 }), 'independence'))
      .toBeGreaterThan(avg(traits({ candor: 5, rule_respect: 5 }, { independence: 5 }), 'independence'));
  });
});

describe('clinicians: the medical staff view', () => {
  it('empty chairs read exactly as the old fixed staff', () => {
    const s = medicalStaffOf({ trainer: null, physician: null, consultantIds: [] });
    expect(s).toEqual({ physicianId: 0, trainerId: 0, consultantIds: [], diagnosticAccuracy: P('clinic.vacantAccuracy'), caution: P('clinic.vacantCaution') });
  });
  it('clearance caution is the physician\'s; the read blends physician and trainer', () => {
    const doc = person({ personId: 2, caution: 0.9, accuracy: 1 });
    const atc = { ...vacantProfile('head_athletic_trainer'), personId: 3, caution: 0.1, accuracy: 0 };
    const s = medicalStaffOf({ trainer: atc, physician: doc, consultantIds: [] });
    expect(s.caution).toBe(0.9);
    expect(s.diagnosticAccuracy).toBeCloseTo(P('clinic.physicianReadWeight'));
    expect([s.physicianId, s.trainerId]).toEqual([2, 3]);
  });
  it('a cautious physician in the chair clears the same case later', () => {
    const c = open('hamstring');
    const mid = { ...c, truth: { ...c.truth, progressDays: c.truth.totalDays * c.truth.imagingFactor * (P('clearAt') + P('cautionShift') / 2) } };
    expect(physicianState(mid, medicalStaffOf({ trainer: null, physician: person({ caution: 0 }), consultantIds: [] })).state).toBe('cleared');
    expect(physicianState(mid, medicalStaffOf({ trainer: null, physician: person({ caution: 1 }), consultantIds: [] })).state).not.toBe('cleared');
  });
});

describe('clinicians: pressing the medical staff (L8.2.2, D11.3.3)', () => {
  it('no written objection on a small gap; 80 percent at the full gap for a middle person; higher when independent', () => {
    expect(objectionChance(person(), 0)).toBe(0);
    expect(objectionChance(person(), 1)).toBeCloseTo(P('clinic.objectionAtFullGap'));
    expect(objectionChance(person({ independence: 1 }), 1)).toBeGreaterThan(objectionChance(person({ independence: 0.2 }), 1));
  });
  it('only a person low on independence gives way', () => {
    expect(yieldChance(person({ independence: 1 }))).toBeLessThan(0.001);
    expect(yieldChance(person({ independence: 0 }))).toBeCloseTo(P('clinic.yieldBase'));
  });
  it('a concussion never moves, whoever is in the chair', () => {
    for (let i = 0; i < 30; i++) expect(answerPress(person({ independence: 0 }), open('concussion'), streams(i)(['a'])).yields).toBe(false);
  });
  it('the doctors\' bar moves only when the person in the chair gives way', () => {
    const who = { toughness: 0.5, trust: 0.5, contractYear: false };
    let firm = 0, soft = 0;
    for (let i = 0; i < 200; i++) {
      if (applyPressure(open('hamstring'), 'ask_trainer', 1001, who, streams(i)(['p']), person({ independence: 1 })).case.doctorsPressed) firm++;
      if (applyPressure(open('hamstring'), 'ask_trainer', 1001, who, streams(i)(['p']), person({ independence: 0 })).case.doctorsPressed) soft++;
    }
    expect(firm).toBe(0);
    // Even a pliable person writes an objection on a not-cleared case more often than not (L8.2.2), so about a quarter.
    expect(soft).toBeGreaterThan(30);
    // Without a person the old rule holds (always moves for a soft-tissue case).
    expect(applyPressure(open('hamstring'), 'ask_trainer', 1001, who, streams(1)(['p'])).case.doctorsPressed).toBe(true);
  });
});

describe('clinicians: demonstrated record (X1.3.1)', () => {
  const league = { daysOutRatio: 1, earlyShare: 0.1, loadMissShare: 0.2 };
  it('no label until enough cases', () => {
    let r = emptyRecord(9, 'team_physician');
    for (let i = 0; i < P('clinic.labelMinCases') - 1; i++) r = recordClearance(r, 5, 10, true);
    expect(describeRecord(r, league)).toEqual([]);
  });
  it('early clearances and early returns show as labels once there are enough', () => {
    let r = emptyRecord(9, 'team_physician');
    for (let i = 0; i < P('clinic.labelMinCases'); i++) r = recordClearance(r, 6, 10, i % 2 === 0);
    expect(describeRecord(r, league)).toEqual(expect.arrayContaining(['returns_players_early', 'clears_players_too_soon']));
  });
  it('presses: holds his ground, or puts it in writing', () => {
    let r = emptyRecord(9, 'head_athletic_trainer');
    for (let i = 0; i < P('clinic.labelMinPresses'); i++) r = recordPress(r, { answer: 'objects_in_writing', yields: false });
    expect(describeRecord(r, league)).toEqual(expect.arrayContaining(['holds_his_ground', 'puts_objections_in_writing']));
  });
});

describe('clinicians: sports science and analytics reads', () => {
  it('a skilled director reads load closer to the truth; a cautious one calls red sooner', () => {
    const err = (acc: number) => {
      let e = 0;
      for (let i = 0; i < 300; i++) e += Math.abs(loadRead({ ...vacantProfile('sports_science_director'), accuracy: acc }, 1, streams(i)(['l'])).estimatedShare - 1);
      return e / 300;
    };
    expect(err(1)).toBeLessThan(err(0));
    const exact = (caution: number) => loadRead({ ...vacantProfile('sports_science_director'), accuracy: 1, caution }, P('clinic.loadRed') - 0.05, streams(1)(['l']));
    expect(exact(1).band).toBe('red');
    expect(exact(0).band).not.toBe('red');
  });
  it('analytics: a skilled director picks the better option more often; empty options throw', () => {
    const opts = [{ id: 'go', winChance: 0.52 }, { id: 'punt', winChance: 0.48 }];
    const hits = (acc: number) => Array.from({ length: 300 }, (_, i) => analyticsRead({ ...vacantProfile('analytics_director'), accuracy: acc }, opts, 'punt', streams(i)(['a'])).recommend === 'go').filter(Boolean).length;
    expect(hits(1)).toBeGreaterThan(hits(0));
    expect(hits(1)).toBeGreaterThan(250);
    expect(() => analyticsRead(null, [], null, streams(1)(['a']))).toThrow();
  });
});

describe('clinicians: fact rows', () => {
  it('every medical staff fact row parses and its stored status is the computed one', () => {
    const file = FactFile.parse(readJson('facts/medical-staff.json'));
    expect(file.rows.length).toBeGreaterThanOrEqual(10);
    for (const r of file.rows) expect(r.status).toBe(computeStatus(r));
  });
});
