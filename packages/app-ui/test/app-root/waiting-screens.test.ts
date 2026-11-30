// Waiting screens (full-app test 2026-11-29): registry screens whose package has merged but that have nothing to
// show yet in the career say why, instead of the shell's "package has not been merged yet" line. Screens with a
// real source keep it. The side panel's Hide choice is the shell's starting state (O1.5.1), kept by the host.
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fillWaitingScreens } from '../../src/app-root/waiting.ts';
import { rt } from '../../src/app-root/text.ts';
import { Shell, SCREENS, t, type RouteEntry, type ScreenProps } from '../../src/shell/index.ts';
import type { SeasonToday } from '../../src/app-root/port.ts';

const today = (level: 'pro' | 'college', over: Partial<SeasonToday> = {}): SeasonToday => ({
  teamName: 'Rivertown', level, seasonYear: 2026, dayIndex: 3, stageLabel: 'Week 2', record: { w: 1, l: 0, t: 0 },
  nextGame: { opponentId: 2, opponent: 'Harbor City', home: true, daysToGame: 4 }, lastResult: 'W 24-17 vs Lakeview',
  standings: [], seasonOver: false, champion: null, ...over,
});
const props = (id: string, nav: string[] = []): ScreenProps => ({
  screen: SCREENS.find((s) => s.id === id)!, location: { path: '/', screenId: id, params: {}, view: {} } as unknown as ScreenProps['location'],
  readOnly: false, navigate: (to) => { nav.push(to); }, setView: () => undefined,
});
const html = (e: RouteEntry | undefined, id: string): string => renderToStaticMarkup(createElement('div', null, e!.render(props(id))));
const NOT_MERGED = /has not been merged yet/i;

describe('waiting screens', () => {
  it('game frame, film, hiring and mods get a reason on a pro career; pro team screens are left to their sources', () => {
    const t: Record<string, RouteEntry> = {};
    fillWaitingScreens(t, { today: today('pro'), gameOpen: false, certified: false });
    for (const id of ['game.pregame', 'game.halftime', 'game.postgame', 'film.viewer', 'film.cutups', 'film.grades', 'film.tagging', 'film.statistics', 'people.hiring']) {
      const out = html(t[id], id);
      expect(out, id).toContain(`data-screen-waiting="${id}"`);
      expect(out, id).not.toMatch(NOT_MERGED);
    }
    expect(html(t['game.pregame'], 'game.pregame')).toContain(rt('root.wait.nextGame', { opponent: 'Harbor City', days: 4 }));
    expect(html(t['game.postgame'], 'game.postgame')).toContain('W 24-17 vs Lakeview');
    expect(html(t['film.viewer'], 'film.viewer')).toContain(rt('root.wait.film').replace(/'/g, '&#x27;'));
    expect(t['team.draft']).toBeUndefined();
    expect(t['team.cap']).toBeUndefined();
  });

  it('college career: draft, circuit, free agency and cap say they are pro screens and point to recruiting', () => {
    const t: Record<string, RouteEntry> = { 'league.recruiting': { render: () => 'board' } };
    fillWaitingScreens(t, { today: today('college'), gameOpen: false, certified: false });
    for (const [id, key] of [['team.draft', 'root.proOnly.draft'], ['team.draft_circuit', 'root.proOnly.circuit'], ['team.free_agency', 'root.proOnly.fa'], ['team.cap', 'root.proOnly.cap']] as const) {
      const out = html(t[id], id);
      expect(out, id).toContain(rt(key).replace(/'/g, '&#x27;'));
      expect(out, id).toContain('data-waiting-go="/league/recruiting"');
    }
  });

  it('never replaces a real route, and leaves the game frame alone while a game is open', () => {
    const real: RouteEntry = { render: () => 'real' };
    const t: Record<string, RouteEntry> = { 'film.viewer': real, 'people.hiring': real, 'school.mods': real };
    fillWaitingScreens(t, { today: today('college'), gameOpen: true, certified: false });
    expect(t['film.viewer']).toBe(real);
    expect(t['people.hiring']).toBe(real);
    expect(t['school.mods']).toBe(real);
    expect(t['game.pregame']).toBeUndefined();
  });

  it('mods shows the real editors screen; Open goes to the in-app editor', () => {
    const t: Record<string, RouteEntry> = { 'football.play_designer': { render: () => 'pd' }, 'football.playbook': { render: () => 'pb' } };
    fillWaitingScreens(t, { today: today('pro'), gameOpen: false, certified: false });
    const out = html(t['school.mods'], 'school.mods');
    expect(out).toContain('data-editor="play-designer"');
    expect(out).toContain('data-editor="playbook-manager"');
    expect(out).not.toContain('data-editor="defense-designer"');
    expect(out).not.toMatch(NOT_MERGED);
  });

  it('the season frame text with no game left', () => {
    const t: Record<string, RouteEntry> = {};
    fillWaitingScreens(t, { today: today('pro', { nextGame: null }), gameOpen: false, certified: false });
    expect(html(t['game.halftime'], 'game.halftime')).toContain(rt('root.wait.noGame'));
  });
});

describe('side panel starting state (O1.5.1)', () => {
  const panel = createElement('p', null, 'panel');
  it('starts shown by default and hidden when the host kept Hide', () => {
    const shown = renderToStaticMarkup(createElement(Shell, { initialPath: '/office/today', sidePanel: panel }));
    expect(shown).toContain('data-side-toggle="hide"');
    const hidden = renderToStaticMarkup(createElement(Shell, { initialPath: '/office/today', sidePanel: panel, sideHidden: true }));
    expect(hidden).toContain('data-side-toggle="show"');
    expect(hidden).not.toContain('>panel<');
    expect(t('shell.sidePanel.show')).toBeTruthy();
  });
});
