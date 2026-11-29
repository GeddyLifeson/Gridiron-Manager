// Draft circuit screen (gap audit item 4): pro days with booking buttons, prospects with measured forties and the
// staff's grade text, interview lines (up to 3), visit notes in words and mental grades as text (MA-48, X1).
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DraftCircuitScreen, draftCircuitRoute, dt, dcTextIds, DRAFT_CIRCUIT_SCREEN_ID, type CircuitIntent, type CircuitUi } from '../../../src/screens/draft-circuit/index.ts';

const view = (over: Partial<CircuitUi> = {}): CircuitUi => ({
  season: 2027,
  proDays: [
    { id: 'pd:11', school: 'Carver State', daysOut: 40, prospects: 6, mine: 2, attendedBy: [5] },
    { id: 'pd:12', school: 'Lakeside', daysOut: 33, prospects: 3, mine: 0, attendedBy: [] },
    { id: 'pd:13', school: 'Pine Ridge', daysOut: 30, prospects: 4, mine: 1, attendedBy: [] },
  ],
  busyDays: [30],
  visitsUsed: 4, visitsMax: 30,
  window: { proDayFirst: 52, proDayLast: 21, visitDeadline: 8 },
  prospects: [
    { personId: 101, name: 'Al Reyes', position: 'CB', school: 'Carver State', mine: true, proDayDaysOut: 40, fortyS: 4.47, watchedByMe: true, staffGrade: '6.8 (some look), your staff, graded 2 workouts', myGrade: 7.1, visited: true, local: false,
      notes: ['Drew up his college protection calls on the board without notes', 'Blamed teammates for his bad plays on film'], mental: [{ attribute: 'football_intelligence', text: '7.0 (thin look)' }] },
    { personId: 102, name: 'Bo Tate', position: 'WR', school: 'Lakeside', mine: false, proDayDaysOut: 33, fortyS: null, watchedByMe: false, staffGrade: null, myGrade: null, visited: false, local: true, notes: [], mental: [] },
  ],
  nextWorkoutDay: 20, nextVisitDay: 52,
  lines: ['board', 'film_review', 'incident', 'install', 'work', 'team'], linesPerInterview: 3, defaultLines: ['board', 'film_review', 'incident'],
  scale: { min: 5, max: 9, step: 0.1 }, ...over,
});
const html = (v: CircuitUi | null) => renderToStaticMarkup(createElement(DraftCircuitScreen, { host: { view: () => v, dispatch: () => 'ok' } }));

describe('draft circuit screen', () => {
  it('shows the window, the visits and the pro days with booking buttons only where the user has players and a free day', () => {
    const h = html(view());
    expect(h).toContain(dt('dc.title', { season: 2027 }));
    expect(h).toContain('data-visits-used="4"');
    expect(h).toContain('data-go-pro-day="pd:11"');
    expect(h).not.toContain('data-go-pro-day="pd:12"'); // none of his players there
    expect(h).not.toContain('data-go-pro-day="pd:13"'); // he is booked that day
    expect(h).toContain(dt('dc.pd.booked'));
  });
  it("lists his groups' prospects with what the club saw, and visit notes in words", () => {
    const h = html(view());
    expect(h).toContain('data-prospect="101"');
    expect(h).not.toContain('data-prospect="102"'); // filter starts on his groups
    expect(h).toContain('4.47');
    expect(h).toContain('Blamed teammates for his bad plays on film');
    expect(h).toContain('data-mental="football_intelligence"');
    expect(h).toContain('data-grade-input="101"');
    expect(h).toContain('data-workout="101"');
    expect(h).toContain('data-visit="101"');
  });
  it('starts with the three default interview lines ticked, and every string comes from the text file', () => {
    const h = html(view());
    for (const l of ['board', 'film_review', 'incident']) expect(h).toMatch(new RegExp(`data-line="${l}"[^>]*checked`));
    expect(h).not.toMatch(/data-line="work"[^>]*checked/);
    for (const l of view().lines) expect(dcTextIds()).toContain(`dc.line.${l}`);
    for (const r of ['ok', 'day_taken', 'out_of_window', 'visits_full', 'not_watched', 'bad_grade', 'bad_lines', 'unknown', 'no_circuit', 'not_on_staff']) expect(dcTextIds()).toContain(`dc.result.${r}`);
  });
  it('says so when there is no circuit, and its route renders the same screen', () => {
    expect(html(null)).toContain(dt('dc.none'));
    const sent: CircuitIntent[] = [];
    const r = draftCircuitRoute({ view: () => view(), dispatch: (i) => { sent.push(i); return 'ok'; } });
    expect(renderToStaticMarkup(r.render({} as never) as never)).toContain('data-circuit="2027"');
    expect(DRAFT_CIRCUIT_SCREEN_ID).toBe('team.draft_circuit');
  });
});
