// Career-wiring audit item 7: the glossary, decision log and settings screens are fed in a career.
import { describe, expect, it } from 'vitest';
import { play, settings } from '@gm/app-services';
import type { SeatWorld } from '../../src/app-root/index.ts';
import { reviewSources } from '../../src/app-root/sources/review.ts';
import { settingsSources, shellDisplayOf } from '../../src/app-root/sources/settings.ts';
import { buildRoutes } from '../../src/routes.ts';

const seatWith = (systemState: Map<string, unknown>, level: 'pro' | 'college' = 'pro'): SeatWorld =>
  ({ world: { systemState } as never, teamId: 1, userPersonId: 900, level, leagueRules: undefined });

const FILTER = { scope: 'all', type: null, gameId: null, who: 'all', clearlyWrongOnly: false } as const;

describe('review sources', () => {
  it('binds the glossary at the seat level and the decision log routes', () => {
    const s = reviewSources(seatWith(new Map(), 'college'));
    expect(s.glossary!.level()).toBe('college');
    const g = s.glossary!.glossary('college', { query: '', domain: null, levelOnly: true, flaggedOnly: false }, null) as unknown as { rows: readonly unknown[] };
    expect(g.rows.length).toBeGreaterThan(0);
    const routes = buildRoutes(s);
    expect(routes['school.glossary']).toBeDefined();
    expect(Object.keys(routes).some((k) => k.includes('decision_log'))).toBe(true);
  });

  it('a career with no stored game shows an empty log; a broken stored game is left out, not thrown', () => {
    const state = new Map<string, unknown>();
    const empty = reviewSources(seatWith(state)).decisionLog!.decisionLog(FILTER) as unknown as { rows: readonly unknown[] };
    expect(empty.rows).toEqual([]);
    state.set(play.DECISION_LOG_KEY, { games: [{ gameId: 7, seasonYear: 2026, entries: [{ broken: true }] }] });
    const after = reviewSources(seatWith(state)).decisionLog!.decisionLog(FILTER) as unknown as { rows: readonly unknown[] };
    expect(after.rows).toEqual([]);
  });
});

describe('settings sources', () => {
  it('the settings screen writes through the store and the shell display follows it', async () => {
    const { store } = await settings.SettingsStore.open(settings.memorySettingsBackend());
    expect(shellDisplayOf(store.all()).theme).toBe('classic');
    let applied = 0;
    const s = settingsSources(store, { onApplied: () => { applied++; } });
    expect(buildRoutes(s)['school.settings']).toBeDefined();
    s.settings!.host.set('display.theme', 'dark');
    s.settings!.host.set('accessibility.textScale', 120);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(applied).toBe(2);
    const d = shellDisplayOf(store.all());
    expect(d.theme).toBe('dark');
    expect(d.textScalePct).toBe(120);
  });

  it('unknown values keep the classic look', () => {
    expect(shellDisplayOf({ 'display.theme': 'neon' }).theme).toBe('classic');
  });
});
