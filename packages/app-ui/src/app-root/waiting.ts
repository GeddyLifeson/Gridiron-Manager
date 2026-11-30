// Screens of the registry that have a real screen but nothing to show yet in this career (full-app test,
// 2026-11-29): before this, they fell through to the shell's "package has not been merged yet" line, which is
// wrong once the package has merged. Each one now says why it is empty and when it fills: the game-day frame
// outside a live game, the film room before any game is on film, hiring below a head coach's chair, and the pro
// team-building screens on a college career (college has no draft, free agency or salary cap, C1 and T). The
// Mods screen (G-96) is mounted on the real editors screen: this build reads no user content folder, so its pack
// list is empty, and its editor list opens the editors that are screens in the app (P7.5.1).
import { createElement } from 'react';
import { editorsHost } from '@gm/app-services';
import type { RouteEntry, RouteTable, ScreenProps } from '../shell/Shell.tsx';
import { EditorsScreen } from '../screens/editors/EditorsScreen.tsx';
import { rt } from './text.ts';
import type { SeasonToday } from './port.ts';

export interface WaitingContext {
  readonly today: SeasonToday;
  /** A game is open on the console (its frame routes are then the real ones). */
  readonly gameOpen: boolean;
  readonly certified: boolean;
}

/** Text id per screen that waits on something in the career, in the order checked. */
const GAME_FRAME = { 'game.pregame': 'root.wait.pregame', 'game.halftime': 'root.wait.halftime', 'game.postgame': 'root.wait.postgame' } as const;
const FILM = ['film.viewer', 'film.cutups', 'film.grades', 'film.tagging', 'film.statistics'] as const;
/** Pro-only screens and why a college career has none (C6, C7, C8; T4 recruiting builds the college roster). */
const PRO_ONLY = { 'team.draft': 'root.proOnly.draft', 'team.draft_circuit': 'root.proOnly.circuit', 'team.free_agency': 'root.proOnly.fa', 'team.cap': 'root.proOnly.cap' } as const;

/** The editors that are screens in this app (tools editors EDITORS ids and titles, P7.5.1) and where they open. */
const IN_APP_EDITORS = [
  { id: 'play-designer', title: 'Play designer', screen: 'football.play_designer', route: '/football/play-designer' },
  { id: 'defense-designer', title: 'Defensive call designer', screen: 'football.defense_designer', route: '/football/defense-designer' },
  { id: 'playbook-manager', title: 'Playbook manager', screen: 'football.playbook', route: '/football/playbook' },
  { id: 'player-designer', title: 'Player designer', screen: 'people.player_designer', route: '/people/player-designer' },
] as const;

function waiting(screenId: string, lines: readonly string[], link?: { readonly label: string; readonly path: string }): RouteEntry {
  return {
    render: (p: ScreenProps) => (
      createElement('section', { 'data-screen-waiting': screenId, className: 'gm-line' },
        ...lines.map((l, i) => createElement('p', { key: i }, l)),
        link ? createElement('button', { type: 'button', key: 'go', 'data-waiting-go': link.path, onClick: () => p.navigate(link.path) }, link.label) : null)
    ),
  };
}

function nextGameLine(today: SeasonToday): string {
  const g = today.nextGame;
  if (!g) return rt('root.wait.noGame');
  return g.daysToGame === 0 ? rt('root.wait.gameToday', { opponent: g.opponent }) : rt('root.wait.nextGame', { opponent: g.opponent, days: g.daysToGame });
}

function modsRoute(t: RouteTable, certified: boolean): RouteEntry {
  const editors = IN_APP_EDITORS.filter((e) => t[e.screen] !== undefined);
  return {
    render: (p) => {
      const host = editorsHost.editorsHost({
        folder: () => null, certified: () => certified, scan: () => [],
        editors: () => editors.map((e) => ({ id: e.id, title: e.title, certifiedAllowed: true })),
        exportErrors: () => undefined,
        openEditor: (id) => { const e = editors.find((x) => x.id === id); if (e) p.navigate(e.route); },
      });
      return createElement('div', { 'data-mods': 'in-app' },
        createElement(EditorsScreen, { view: host.view(), readOnly: p.readOnly, onIntent: (i) => host.dispatch(i) }),
        createElement('p', { className: 'gm-line', 'data-mods-note': '' }, rt('root.wait.modsFolder')));
    },
  };
}

/** Adds a route for each waiting screen the table has no route for; screens with a real source are left alone. */
export function fillWaitingScreens(t: Record<string, RouteEntry>, ctx: WaitingContext): void {
  const missing = (id: string): boolean => t[id] === undefined;
  if (!ctx.gameOpen) {
    for (const [id, key] of Object.entries(GAME_FRAME)) {
      if (!missing(id)) continue;
      const lines = [rt(key), nextGameLine(ctx.today), ...(id === 'game.postgame' && ctx.today.lastResult ? [rt('root.lastResult', { line: ctx.today.lastResult })] : [])];
      t[id] = waiting(id, lines, { label: rt('root.wait.toToday'), path: '/office/today' });
    }
  }
  for (const id of FILM) if (missing(id)) t[id] = waiting(id, [rt('root.wait.film')], { label: rt('root.wait.toToday'), path: '/office/today' });
  if (missing('people.hiring')) t['people.hiring'] = waiting('people.hiring', [rt('root.wait.hiring')]);
  if (ctx.today.level === 'college') {
    for (const [id, key] of Object.entries(PRO_ONLY)) {
      if (missing(id)) t[id] = waiting(id, [rt(key)], missing('league.recruiting') ? undefined : { label: rt('root.proOnly.recruiting'), path: '/league/recruiting' });
    }
  }
  if (missing('school.mods')) t['school.mods'] = modsRoute(t, ctx.certified);
}
