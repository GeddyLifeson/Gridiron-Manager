// The coach's screens hook into the career root through hubSources: with a generated world and a user they mount
// the six coach screens, the Office list and the notebook; a quick start (no world) or a world with no user mounts
// none. The host here is a stand-in of the app-services empty views; app-services tests the host on a real save
// (coach-state.test.ts, live.test.ts).
import { describe, expect, it } from 'vitest';
import { careerScreens } from '@gm/app-services';
import { coachSources } from '../../src/app-root/sources/index.ts';
import type { ScreenProps } from '../../src/shell/index.ts';

type Input = Parameters<typeof coachSources>[0];
const input = (world: unknown): Input => ({ world } as unknown as Input);
const E = careerScreens.EMPTY_VIEWS;
const R: readonly string[] = [];
const P = {} as ScreenProps;
const made: unknown[] = [];
const stand = (w: unknown): careerScreens.CareerHost => {
  made.push(w);
  return {
    personId: 7,
    career: () => E.career(R, 'Sam Doyle'), jobMarket: () => E.jobMarket(R), contract: () => E.contract(R), record: () => E.record(R),
    finance: () => E.finance(R), life: () => E.life(R),
    assignments: () => ({ rights: R, jobTitle: 'Quality control coach (offense)', bossName: null, freeHours: 12, rows: [] }),
    notebook: () => null, ledger: () => ({ own: null, boss: null }), notebookAct: () => ({ ok: true }), notebookText: () => '', answerFinanceOffer: () => ({ ok: false, key: 'none' }),
  };
};

describe('coach sources in hubSources', () => {
  it('a quick start or a world with no user mounts no coach screens and builds no host', () => {
    expect(coachSources(input(null), stand)).toEqual({});
    expect(coachSources(input({ userPersonId: null }), stand)).toEqual({});
    expect(made).toEqual([]);
  });
  it('a world with a user mounts the coach screens, the Office list and the notebook over a host for that world', () => {
    const w = { userPersonId: 7 };
    const s = coachSources(input(w), stand, () => null, () => null);
    expect(made).toEqual([w]);
    expect(Object.keys(s).sort()).toEqual(['assignments', 'career', 'interviews', 'notebook']);
    expect(s.career!.finance(P)).toEqual(E.finance(R));
  });
});
