// Settings in a career (career-wiring audit item 7; G-98, O5.3): the settings screen over the app's settings
// store, and the shell display and sound values read from the same store, so a change on the screen shows at
// once. The store does the checks (type, range, certified lock, fixed at creation); the app-services settings host
// queues the async writes. Save-scope values go to the save header only once a career save takes them (not yet:
// the career save has no settings block), so for now they live in the store's file like the user scope.
import { settingsHost, type settings } from '@gm/app-services';
import type { RouteSources } from '../../routes.ts';
import type { ShellDisplay } from '../../shell/Shell.tsx';

export type SettingsSources = Pick<RouteSources, 'settings'>;

export interface SettingsSourceOptions {
  /** The open career is certified (N4). */
  readonly certified?: () => boolean;
  /** True between the first and last game of a season (O5.3.1: save-scope changes then go in the decision log). */
  readonly midSeason?: () => boolean;
  /** Called once a change has been applied, so the root draws the new values. */
  readonly onApplied?: () => void;
}

/** The settings route over a store. The career exists, so settings fixed at creation refuse changes. */
export function settingsSources(store: settings.SettingsStore, o: SettingsSourceOptions = {}): SettingsSources {
  const host = settingsHost.settingsHost({
    store, certified: o.certified ?? (() => false), afterCreation: () => true, midSeason: o.midSeason ?? (() => false),
  });
  const after = () => { void host.settled().then(() => o.onApplied?.()); };
  return {
    settings: {
      host: {
        values: () => host.values(), certified: () => host.certified(),
        set: (k, val) => { host.set(k, val); after(); },
        reset: (k) => { host.reset(k); after(); },
      },
    },
  };
}

const THEMES: readonly ShellDisplay['theme'][] = ['system', 'light', 'dark', 'high-contrast', 'classic'];
const VISIONS: readonly ShellDisplay['colourVision'][] = ['none', 'protan', 'deutan', 'tritan'];

/** The shell's display block from the store's values; a missing or unknown value keeps the classic default. */
export function shellDisplayOf(values: Readonly<Record<string, unknown>>): Partial<ShellDisplay> {
  const theme = values['display.theme'], vision = values['accessibility.colourVision'];
  const num = (k: string): number | undefined => (typeof values[k] === 'number' ? (values[k] as number) : undefined);
  const ui = num('display.interfaceScale'), text = num('accessibility.textScale');
  return {
    theme: THEMES.includes(theme as ShellDisplay['theme']) ? (theme as ShellDisplay['theme']) : 'classic',
    ...(VISIONS.includes(vision as ShellDisplay['colourVision']) ? { colourVision: vision as ShellDisplay['colourVision'] } : {}),
    ...(ui !== undefined ? { interfaceScalePct: ui } : {}),
    ...(text !== undefined ? { textScalePct: text } : {}),
    ...(typeof values['accessibility.reducedMotion'] === 'boolean' ? { reducedMotion: values['accessibility.reducedMotion'] } : {}),
  };
}
