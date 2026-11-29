// Staff work week screen (S3.1.1 week screen, O7.3.1): the task list with due slots, hours and states; a film desk
// task opens its form with no answers in it (S3.3.1 rule 6); a duty done elsewhere names its screen; last week's
// grades show by product. Models are built by hand in the app-services view shapes.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaffWorkScreen, staffWorkRoute, STAFF_WORK_SCREEN_ID, type StaffFormScreenView, type StaffWorkScreenView } from '../../../src/screens/staff-work/index.ts';

const model: StaffWorkScreenView = {
  season: 2026, worldWeek: 5, seatId: 41, hours: 14.5,
  tasks: [
    { dutyId: 'duty:breakdown', title: 'Opponent film breakdown', kind: 'tagging', tool: 'film_tagging', ownership: 'own', due: 'G-4 08:00', hours: 10, handedIn: false, form: 'rows' },
    { dutyId: 'duty:tendency', title: 'Tendency report', kind: 'tendency', tool: 'report', ownership: 'own', due: 'G-3 18:00', hours: 4.5, handedIn: true, form: 'tendency' },
    { dutyId: 'duty:signals', title: 'Signal calls', kind: 'signal', tool: 'signal_card', ownership: 'own', due: null, hours: 0, handedIn: false, form: 'elsewhere' },
  ],
  last: {
    season: 2026, worldWeek: 4, hours: 13,
    products: [
      { dutyId: 'duty:breakdown', title: 'Opponent film breakdown', grade: 71.4, truth: 71.4, boss: null, pending: null, late: false, used: true, hours: 10 },
      { dutyId: 'duty:tendency', title: 'Tendency report', grade: null, truth: 60, boss: null, pending: 'boss', late: true, used: 'boss_decides', hours: 3 },
    ],
  },
};

const rows: StaffFormScreenView = {
  kind: 'rows', dutyId: 'duty:breakdown', title: 'Opponent film breakdown', fields: ['down', 'personnel', 'coveragePost'],
  rows: Array.from({ length: 25 }, () => ({ down: null, personnel: null, coveragePost: null })),
  choices: { down: ['1', '2', '3'], personnel: ['11', '12'], coveragePost: ['cover1', 'cover3'] }, saved: null,
};
const report: StaffFormScreenView = { kind: 'tendency', dutyId: 'duty:tendency', title: 'Tendency report', sample: 140, keys: ['offense:d1:run', 'offense:red_zone:pass'], saved: [{ key: 'offense:d1:run', share: 0.62, n: 40 }] };
const forms = (id: string) => (id === rows.dutyId ? rows : id === report.dutyId ? report : null);

describe('staff work screen', () => {
  const html = renderToStaticMarkup(createElement(StaffWorkScreen, { model, form: forms, onCommand: () => 'ok' as const }));
  it('lists the week\'s tasks with due slot, hours and state, and the hours on his list', () => {
    expect(html).toContain('Opponent film breakdown');
    expect(html).toContain('G-4 08:00');
    expect(html).toContain('handed in');
    expect(html).toContain('to do');
    expect(html).toContain('Hours on your list: 14.5');
  });
  it('names the screen of a duty done elsewhere and opens forms only for film desk duties', () => {
    expect(html).toContain('Done on the signal card screen');
    expect((html.match(/>Open</g) ?? []).length).toBe(2);
  });
  it('shows last week\'s grades by product, late work and a grade still waiting on the boss', () => {
    expect(html).toContain('Last week');
    expect(html).toContain('>71<');
    expect(html).toContain('late, a colleague finished it');
    expect(html).toContain('waiting on the boss');
  });
  it('a tag form shows blank rows a page at a time with the tag vocabulary and no answers', () => {
    const f = renderToStaticMarkup(createElement(StaffWorkScreen, { model, form: forms, onCommand: () => 'ok' as const, openDuty: rows.dutyId }));
    expect(f).toContain('Rows 1 to 20 of 25');
    expect(f).toContain('Coverage after snap');
    expect(f).toContain('<option value="cover3">cover3</option>');
    expect(f).not.toMatch(/value="(1|2|3|11|12|cover1|cover3)" selected/);
    expect(f).toContain('Hand in');
  });
  it('a tendency report form lists the cells he may claim and keeps what he handed in', () => {
    const f = renderToStaticMarkup(createElement(StaffWorkScreen, { model, form: forms, onCommand: () => 'ok' as const, openDuty: report.dutyId }));
    expect(f).toContain('Plays in the sample: 140');
    expect(f).toContain('offense:d1:run');
    expect(f).toContain('value="62"');
  });
  it('says so when the seat has no duties, and routes under its registry id', () => {
    expect(renderToStaticMarkup(createElement(StaffWorkScreen, { model: null, form: forms, onCommand: () => 'ok' as const }))).toContain('no staff duties');
    expect(STAFF_WORK_SCREEN_ID).toBe('people.staff_work');
    expect(typeof staffWorkRoute(() => model, forms, () => 'ok' as const).render).toBe('function');
  });
});
