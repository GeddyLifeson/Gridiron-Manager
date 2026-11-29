// H5 health screen: draws the report for the viewer's rung and every press button sends its intent to the host.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HealthScreen, healthRoute, healthTextIds, ht, SCREEN_ID, type HealthUiIntent, type UiHealth } from '../../../src/screens/health/index.ts';

const ROW = {
  caseId: 4, personId: 70, name: 'Test Player', position: 'LB', typeId: 'knee', state: 'cleared_with_limits',
  limits: { snapCap: 0.5, noContactPractice: true, maxPractice: 'limited' }, rangeDays: [3, 7] as const, protocolStep: null, practice: 'limited', pressed: 0,
  kinds: ['ask_trainer', 'ask_player', 'override_snap_cap'] as const,
};
const VIEW: UiHealth = { viewer: 'head_coach', scope: 'team', ranges: true, rows: [ROW], last: null };
const html = (view: UiHealth | null, readOnly = false) => renderToStaticMarkup(createElement(HealthScreen, { view, readOnly, onIntent: () => {} }));

describe('health screen', () => {
  it('names team.health and has text for every state, practice label and press kind it draws', () => {
    expect(SCREEN_ID).toBe('team.health');
    const ids = new Set(healthTextIds());
    for (const k of ['not_cleared', 'cleared_with_limits', 'cleared']) expect(ids.has(`health.state.${k}`)).toBe(true);
    for (const k of ['full', 'limited', 'dnp']) expect(ids.has(`health.practice.${k}`)).toBe(true);
    for (const k of ROW.kinds) expect(ids.has(`health.ask.${k}`)).toBe(true);
  });
  it('draws the row with range, limits and one button per kind', () => {
    const h = html(VIEW);
    expect(h).toContain('Test Player');
    expect(h).toContain(ht('health.range', { low: 3, high: 7 }));
    expect(h).toContain(ht('health.limits.snap', { pct: 50 }));
    expect(h.match(/data-press=/g)).toHaveLength(3);
  });
  it('hides ranges below the rung that sees them, and shows the empty report', () => {
    expect(html({ ...VIEW, ranges: false, scope: 'group' })).not.toContain(ht('health.range', { low: 3, high: 7 }));
    expect(html({ ...VIEW, rows: [] })).toContain(ht('health.empty'));
  });
  it('read-only disables every press button', () => {
    expect(html(VIEW, true).match(/disabled=""/g)).toHaveLength(3);
  });
  it('the route sends a press to the host and opens the player card itself', () => {
    const sent: HealthUiIntent[] = [];
    const went: string[] = [];
    const entry = healthRoute({ view: () => VIEW, lastRefusal: () => null, dispatch: (i) => sent.push(i) });
    const el = entry.render({ readOnly: false, navigate: (to: string) => went.push(to) } as never) as { props: { onIntent(i: HealthUiIntent): void } };
    el.props.onIntent({ kind: 'press', caseId: 4, pressure: 'ask_player' });
    el.props.onIntent({ kind: 'open_player', personId: 70 });
    expect(sent).toEqual([{ kind: 'press', caseId: 4, pressure: 'ask_player' }]);
    expect(went).toEqual(['/team/player/70']);
  });
  it('a surgery row shows the options, three ask buttons for the head coach, and sends the ask to the host', () => {
    const surgery = { operativeReturnInDays: 222, worsenPerGame: 0.04, factId: 'F-injury-cat-0030', surgeryDay: null, decided: null, canAsk: true };
    const view: UiHealth = { ...VIEW, rows: [{ ...ROW, typeId: 'turf_toe', surgery }], lastSurgery: { caseId: 4, personId: 70, ask: 'play', surgery: false } };
    const h = html(view);
    expect(h).toContain(ht('health.surgery.options', { days: 222, pct: 4 }));
    expect(h.match(/data-surgery-ask=/g)).toHaveLength(3);
    expect(h).toContain(ht('health.surgery.chose_play', { name: 'Test Player' }));
    expect(html({ ...view, rows: [{ ...ROW, surgery: { ...surgery, canAsk: false } }] })).toContain(ht('health.surgery.not_yours'));
    expect(html({ ...view, rows: [{ ...ROW, surgery: { ...surgery, canAsk: false, surgeryDay: 12 } }] })).toContain(ht('health.surgery.done'));
    const sent: HealthUiIntent[] = [];
    const entry = healthRoute({ view: () => view, lastRefusal: () => null, dispatch: (i) => sent.push(i) });
    const el = entry.render({ readOnly: false, navigate: () => {} } as never) as { props: { onIntent(i: HealthUiIntent): void } };
    el.props.onIntent({ kind: 'surgery', caseId: 4, ask: null });
    expect(sent).toEqual([{ kind: 'surgery', caseId: 4, ask: null }]);
  });
});
