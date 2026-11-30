// The film viewer's on-field list (Marlon, 2026-11-30): both sides' players for the play, with number, name and
// position, offense first and each side in position order; a row picks that player.
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OnField } from '../../src/screens/film/FilmViewer.tsx';
import type { FilmPlayDataLike } from '../../src/screens/film/types.ts';

const slots = [
  { slot: 0, side: 1 as const, personId: 10, jersey: 12, role: 'QB' },
  { slot: 1, side: 1 as const, personId: 11, jersey: 77, role: 'LT' },
  { slot: 2, side: 0 as const, personId: 20, jersey: 24, role: 'CB' },
  { slot: 3, side: 0 as const, personId: 21, jersey: 91, role: 'DE' },
];
const record = { slots, situation: { offenseSide: 1, lineOfScrimmageX: 40, lineToGainX: 50, attackDir: 1 }, viewerSide: 0, base: { odk: 'O' } } as unknown as FilmPlayDataLike['record'];
const names: Record<number, string> = { 10: 'Ray Holcomb', 11: 'Dale Pruitt', 20: 'Vic Amato' };

describe('on-field list', () => {
  it('lists both sides with number, name and position, offense first and in position order', () => {
    const html = renderToStaticMarkup(createElement(OnField, { record, name: (id: number) => names[id] ?? null, selected: 3, onPick: () => undefined }));
    expect(html.indexOf('Offense')).toBeLessThan(html.indexOf('Defense (us)'));
    expect(html.indexOf('Dale Pruitt')).toBeLessThan(html.indexOf('Ray Holcomb')); // tackle before quarterback
    expect(html.indexOf('>91<')).toBeLessThan(html.indexOf('>24<')); // end before corner
    expect(html).toMatch(/Vic Amato<\/td><td[^>]*>CB/);
    expect(html).toMatch(/data-on-field-row="3" aria-selected="true"/);
    expect(html).toContain('—'); // no name known for 21
  });

  it('calls the sides kicking and receiving on a kick', () => {
    const kick = { ...record, base: { odk: 'K' } } as unknown as FilmPlayDataLike['record'];
    const html = renderToStaticMarkup(createElement(OnField, { record: kick, name: () => null, selected: null, onPick: () => undefined }));
    expect(html).toMatch(/Kicking side/);
    expect(html).toMatch(/Receiving side/);
  });
});
