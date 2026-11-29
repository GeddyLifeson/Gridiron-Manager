// Cutdown screen (team.cutdown, M6.4, L5.2.1): renders in the shell frame; with final say the orders are the
// cut and there is no push-strength choice; advising, the push strength is chosen and the holder named;
// delegated, no orders can be filed; unwatched players show no grade (MA-48).
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Shell, SCREENS } from '../../../src/shell/index.ts';
import { cdTextIds, ct, cutdownRoute, CutdownScreen, CUTDOWN_SCREEN_ID, type CutdownIntent, type CutdownUi } from '../../../src/screens/cutdown/index.ts';

function view(over: Partial<CutdownUi> = {}): CutdownUi {
  return {
    teamId: 4, seasonYear: 2027, authority: 'advise', holder: { personId: 9, name: 'Pat Doyle', title: 'General manager' }, respect: 62,
    limit: 53, count: 55, toCut: 2, insists: 0, mayDelegate: false, delegated: false, lastSeason: null,
    lines: [
      { personId: 11, name: 'Sam Reed', position: 'QB', age: 24, grade: { state: 'graded', mean: 61, low: 55, high: 67, looks: 12 }, request: { ask: 'keep', strength: 'insist' }, last: null },
      { personId: 12, name: 'Lee Hart', position: 'WR', age: null, grade: { state: 'unwatched' }, request: null, last: { ask: 'release', granted: false, reason: 'overruled' } },
    ],
    ...over,
  };
}
const html = (v: CutdownUi | null, readOnly = false, onIntent: (i: CutdownIntent) => void = () => {}) =>
  renderToStaticMarkup(createElement(CutdownScreen, { view: v, strength: 'recommend', readOnly, onStrength: () => {}, onIntent }));

describe('cutdown screen', () => {
  it('is registered and its route entry renders in the shell frame', () => {
    expect(SCREENS.some((s) => s.id === CUTDOWN_SCREEN_ID)).toBe(true);
    const out = renderToStaticMarkup(createElement(Shell, { initialPath: '/team/cutdown', routes: { [CUTDOWN_SCREEN_ID]: cutdownRoute({ view: () => view(), dispatch: () => {} }) } }));
    expect(out).toContain(`data-screen="${CUTDOWN_SCREEN_ID}"`);
    expect(out).toContain('data-cutdown="4"');
  });

  it('advising: names the holder and respect, offers push strengths, shows the grade band and no grade for the unwatched', () => {
    const out = html(view());
    expect(out).toContain(ct('cd.authority.advise', { holder: 'Pat Doyle, General manager', respect: 62 }));
    expect(out).toContain(ct('cd.count', { count: 55, limit: 53, toCut: 2 }));
    expect(out).toContain('data-strength="insist"');
    expect(out).toContain(ct('cd.grade', { mean: 61, low: 55, high: 67, looks: 12 }));
    expect(out).toContain(`data-grade="unwatched">${ct('cd.unwatched')}`);
    expect(out).toContain(ct('cd.request.keep', { strength: ct('cd.strength.insist') }));
    expect(out).toContain(`${ct('cd.last.refused')}: ${ct('cd.reason.overruled')}`);
    expect(out).toContain(ct('cd.order.release', { name: 'Lee Hart' }));
  });

  it('with final say: no push strength choice, a hand-over button, and orders read as the cut', () => {
    const out = html(view({ authority: 'decide', holder: null, mayDelegate: true, respect: 100 }));
    expect(out).toContain(ct('cd.authority.decide'));
    expect(out).not.toContain('data-strength=');
    expect(out).toContain(ct('cd.delegate.on'));
    expect(out).toContain(ct('cd.request.keepOrder'));
  });

  it('delegated or read only: no order buttons', () => {
    const del = html(view({ authority: 'delegated', mayDelegate: true, delegated: true }));
    expect(del).not.toContain('data-order=');
    expect(del).toContain(ct('cd.delegate.off'));
    expect(html(view(), true)).not.toContain('data-order=');
    expect(html(null)).toContain(ct('cd.none'));
  });

  it('every string id resolves', () => {
    for (const id of cdTextIds()) expect(ct(id)).not.toBe(id);
  });
});
