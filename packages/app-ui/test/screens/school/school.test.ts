// School screen (G-94): each tab renders from teaching data; text ids resolve; prerequisites are shown and
// never block; ungradable lessons and thinly sourced terms are flagged.
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SCREENS } from '../../../src/shell/index.ts';
import { SchoolScreen, KneelCardView, schoolTextIds, st, parseTab, SCHOOL_SCREEN_IDS, type SchoolData, type SchoolTab } from '../../../src/screens/school/index.ts';

const data: SchoolData = {
  map: {
    passed: 1, mastered: 0, total: 2,
    courses: [{ id: 'run', order: 4, title: 'The run game', state: 'in_progress', lessons: [
      { id: 'run.gaps_techniques', title: 'Gaps and techniques', minutes: 12, level: 'both', state: 'passed', prerequisites: [], gradable: true, flaggedTerms: [], otherLevel: false },
      { id: 'run.inside_zone', title: 'Inside zone', minutes: 12, level: 'both', state: 'not_started', prerequisites: ['run.gaps_techniques'], gradable: false, flaggedTerms: [{ id: 'term.inside-zone', status: '2 of 3' }], otherLevel: false },
    ] }],
  },
  drills: { callSpeed: [{ session: 1, median: 9.5, worst: 21 }], recognition: { byFamily: [{ key: 'cover4', n: 5, correct: 2, share: 0.4 }], mostMissed: 'cover4' }, protection: [], clock: [] },
  development: { patterns: [], offers: [{ duty: 'duty:S3.3.1', lessons: ['defense.shells'], drills: ['recognition'] }] },
  current: { bucket: 'fourth_down:short', decisionType: 'fourth_down', games: 6, decisions: 8, chosen: { punt: 6, go: 2 }, modelFavoured: { go: 8 }, costPerGame: 0.02, lesson: 'situations.fourth_down', drill: null },
};
const html = (tab: SchoolTab) => renderToStaticMarkup(createElement(SchoolScreen, { tab, data, onTab: () => {} }));

describe('school screen', () => {
  it('fills registered screens', () => {
    const ids = new Set(SCREENS.map((s) => s.id));
    for (const id of Object.values(SCHOOL_SCREEN_IDS)) expect(ids.has(id)).toBe(true);
  });
  it('lessons tab shows states, prerequisites as text, the no-pack note and flagged terms', () => {
    const h = html('lessons');
    expect(h).toContain('Builds on: run.gaps_techniques');
    expect(h).toContain(st('school.no_pack'));
    expect(h).toContain('term.inside-zone (2 of 3)');
    expect(h).toContain('1 of 2 lessons passed');
    expect(h).not.toContain('disabled');
  });
  it('drills and development tabs', () => {
    expect(html('drills')).toContain('The look that fools you most: cover4');
    const d = html('development');
    expect(d).toContain('last 6 games you made 8 fourth down decisions');
    expect(d).toContain('2.0 win-probability points');
    expect(d).toContain('duty:S3.3.1: defense.shells');
  });
  it('every text id used resolves and tabs parse', () => {
    for (const t of ['lessons', 'drills', 'development'] as const) expect(html(t)).not.toMatch(/school\.[a-z_.]+/);
    expect(schoolTextIds().length).toBeGreaterThan(20);
    expect(parseTab('nope')).toBe('lessons');
  });
});

describe('kneel-down card (N5.3.3)', () => {
  const card = { id: 'kneel.3', level: 'pro' as const, clockS: 98, down: 2 as const, opponentTimeouts: 1, pastTwoMinute: true, timeoutsPerHalf: 3 };
  const last = {
    problem: { ...card, id: 'kneel.2' }, answer: { canKneelOut: true, kneels: 2 }, correct: false,
    plan: { canKneelOut: false, kneels: 3, clockLeftS: 12, steps: [{ down: 2, clockAtSnap: 98, clockAfterPlay: 96, stop: 'timeout' as const, clockAtNextSnap: 96 }] },
  };
  type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
  const buttons = (n: unknown, out: El[] = []): El[] => {
    if (Array.isArray(n)) { for (const c of n) buttons(c, out); return out; }
    if (n && typeof n === 'object' && 'props' in n) { const e = n as El; if (e.type === 'button') out.push(e); buttons(e.props.children, out); }
    return out;
  };

  it('shows the card, one yes button per down left plus no, and the worked answer', () => {
    const h = renderToStaticMarkup(createElement(SchoolScreen, { tab: 'drills', data: { ...data, kneel: { card, last } }, onTab: () => {} }));
    expect(h).toContain('1:38 left in the half');
    expect(h).toContain('Opponent timeouts: 1 of 3');
    expect(h).toContain('Yes, 3 kneel(s)');
    expect(h).not.toContain('Yes, 4 kneel(s)');
    expect(h).toContain('Not right (kneel.2)');
    expect(h).toContain('0:12 is left after the last down');
    expect(h).toContain('opponent timeout, next snap at 1:36');
  });

  it('each answer button sends its answer to the host', () => {
    const got: unknown[] = [];
    const tree = KneelCardView({ drill: { card, last: null }, onAnswer: (a) => got.push(a) });
    const bs = buttons(tree);
    expect(bs.map((b) => b.props['data-answer'])).toEqual(['yes-1', 'yes-2', 'yes-3', 'no']);
    for (const b of bs) (b.props.onClick as () => void)();
    expect(got).toEqual([{ canKneelOut: true, kneels: 1 }, { canKneelOut: true, kneels: 2 }, { canKneelOut: true, kneels: 3 }, { canKneelOut: false, kneels: 0 }]);
  });
});
