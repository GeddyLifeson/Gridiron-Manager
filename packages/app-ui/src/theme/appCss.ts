// The app-wide stylesheet (Classic overhaul, MA-84; O6.2.1 tokens, O6.1.2 density, O6.4.1 motion).
//
// Every screen is built from plain elements (section, h2, table, button, select ...) plus a few shared classes
// (gm-panel, gm-table, gm-tabs ...). This sheet gives all of them one look, scoped to `.gm-app`, so a screen gets
// the design system without carrying styles of its own. It reads tokens only (no literal colour: the O6.2.1 lint)
// and works in every theme; the period flavour of the default Classic theme comes from its token values:
// a dark program-cover ground, scoreboard lamp amber, and the three-band stripe of 1970s and 1980s pro football.
//
// Rules kept from the bible: table rows stay 24 px at 100 % (O6.1.2), numbers use tabular figures, transitions
// last at most 120 ms and never delay input (O6.4.1), and reduced motion removes them all (O5.5.2).
import { v } from '../tokens/index.ts';

/** A colour token mixed toward transparent: `mix('accent.default', 20)` is 20 % accent. */
export const mix = (path: string, pct: number): string => `color-mix(in srgb, ${v(path)} ${pct}%, transparent)`;

/** The three-band stripe (era.stripeA/B/C) as a background image, `px` tall in total. */
export const stripe = (px = 3): string => {
  const b = px / 3;
  return `linear-gradient(to bottom, ${v('era.stripeA')} 0 ${b}px, ${v('era.stripeB')} ${b}px ${2 * b}px, ${v('era.stripeC')} ${2 * b}px ${px}px)`;
};

/** Faces: the condensed display face for headings and labels; the body face for reading and tables. */
const DISPLAY = 'var(--gm-font-display)';
const S = (n: number) => `calc(var(--gm-space) * ${n})`;
const HAIR = 'var(--gm-line-weight-hair)';
const R = 'var(--gm-radius)';
const FAST = '90ms';

/** A down-chevron for select fields, drawn with two gradients so it takes the token colour. */
const chevron = `linear-gradient(45deg, transparent 50%, ${v('text.muted')} 50%), linear-gradient(135deg, ${v('text.muted')} 50%, transparent 50%)`;

export const APP_CSS = `
:where(.gm-app) { font-family: var(--gm-font); font-feature-settings: var(--gm-font-features); font-variant-numeric: tabular-nums; color: ${v('text.ink')};
  --ink: ${v('text.ink')}; --muted: ${v('text.muted')}; --line: ${v('line.default')}; --panel: ${v('surface.panel')}; --bg: ${v('surface.bg')}; --accent: ${v('accent.default')}; }
:where(.gm-app) ::selection { background: ${mix('accent.default', 40)}; }
:where(.gm-app) * { scrollbar-width: thin; scrollbar-color: ${v('line.strong')} transparent; }

/* Headings: condensed caps, the way programs and broadcast captions set them. */
:where(.gm-app) h1, :where(.gm-app) h2, :where(.gm-app) h3, :where(.gm-app) h4, :where(.gm-app) legend, :where(.gm-app) th, :where(.gm-app) summary { font-family: ${DISPLAY}; }
:where(.gm-app) h1 { font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; line-height: 1.05; }
:where(.gm-app) h2 { font-size: var(--gm-type-lg); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; margin: ${S(4)} 0 ${S(2)} 0; color: ${v('text.ink')}; }
:where(.gm-app) h3 { font-size: var(--gm-type-md); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; margin: ${S(3)} 0 ${S(1.5)} 0; color: ${v('accent.default')}; }
:where(.gm-app) h4 { font-size: var(--gm-type-sm); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; margin: ${S(2)} 0 ${S(1)} 0; color: ${v('text.muted')}; }
:where(.gm-app) p { margin: ${S(1.5)} 0; }
:where(.gm-app) small { color: ${v('text.muted')}; }
:where(.gm-app) a { color: ${v('accent.default')}; text-decoration-thickness: 1px; text-underline-offset: 2px; }
:where(.gm-app) code, :where(.gm-app) kbd { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 0.92em; background: ${v('surface.raised')};
  border: ${HAIR} solid ${v('line.default')}; border-radius: 3px; padding: 0 ${S(1)}; }
:where(.gm-app) hr { border: 0; height: 3px; background: ${stripe(3)}; margin: ${S(4)} 0; opacity: 0.8; }

/* Panels: a section with a heading is a card, like a page of the weekly game program. */
:where(.gm-app) .gm-panel, :where(.gm-main) section:has(> h2), :where(.gm-main) section:has(> h3), :where(.gm-main) article:has(> h2), :where(.gm-main) article:has(> h3), :where(.gm-app) .gm-card {
  background: ${v('surface.panel')}; border: ${HAIR} solid ${v('line.default')}; border-radius: ${R};
  padding: ${S(2)} ${S(4)} ${S(3)} ${S(4)}; margin: 0 0 ${S(3)} 0; position: relative;
  box-shadow: 0 1px 0 ${mix('text.ink', 4)} inset, 0 ${S(0.5)} ${S(3)} ${mix('field.shadow', 22)}; }
:where(.gm-app) .gm-panel::before, :where(.gm-main) section:has(> h2)::before, :where(.gm-main) article:has(> h2)::before {
  content: ""; position: absolute; left: -1px; right: -1px; top: -1px; height: 3px; border-radius: ${R} ${R} 0 0; background: ${stripe(3)}; }
:where(.gm-main) section section:has(> h2), :where(.gm-main) section section:has(> h3), :where(.gm-main) section article:has(> h3) { background: ${v('surface.raised')}; box-shadow: none; }
:where(.gm-main) section section:has(> h2)::before { display: none; }
:where(.gm-app) :is(section, article):has(> h2) > h2:first-child { margin-top: ${S(2)}; }
:where(.gm-app) :is(section, article):has(> h3) > h3:first-child { margin-top: ${S(1.5)}; }
:where(.gm-app) fieldset { border: ${HAIR} solid ${v('line.default')}; border-radius: ${R}; padding: ${S(2)} ${S(3)} ${S(3)}; margin: ${S(2)} 0; background: ${mix('surface.raised', 50)}; }
:where(.gm-app) legend { padding: 0 ${S(1.5)}; font-size: var(--gm-type-sm); font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: ${v('text.muted')}; }
:where(.gm-app) details { border: ${HAIR} solid ${v('line.default')}; border-radius: ${R}; padding: ${S(1)} ${S(3)}; margin: ${S(2)} 0; background: ${v('surface.panel')}; }
:where(.gm-app) summary { cursor: pointer; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: ${v('text.ink')}; padding: ${S(1)} 0; }
:where(.gm-app) dl { display: grid; grid-template-columns: max-content 1fr; gap: ${S(1)} ${S(4)}; }
:where(.gm-app) dt { color: ${v('text.muted')}; font-family: ${DISPLAY}; text-transform: uppercase; letter-spacing: 0.05em; }
:where(.gm-app) dd { margin: 0; }

/* Buttons. Plain buttons are quiet; the main action on a screen is filled with the accent (.gm-primary). */
:where(.gm-app) button { font: inherit; font-family: ${DISPLAY}; font-weight: 600; font-size: var(--gm-type-md); letter-spacing: 0.04em; text-transform: uppercase;
  color: ${v('text.ink')}; background: ${v('surface.raised')}; border: ${HAIR} solid ${v('line.strong')}; border-radius: ${R};
  padding: ${S(1)} ${S(3)}; min-height: calc(var(--gm-row) + ${S(1)}); cursor: pointer; line-height: 1.1;
  transition: background-color ${FAST} linear, border-color ${FAST} linear, color ${FAST} linear; }
:where(.gm-app) button:hover:not(:disabled) { border-color: ${v('accent.default')}; background: ${mix('accent.default', 14)}; }
:where(.gm-app) button:active:not(:disabled) { background: ${mix('accent.default', 26)}; }
:where(.gm-app) button:disabled { opacity: 0.45; cursor: not-allowed; }
:where(.gm-app) button[aria-pressed="true"], :where(.gm-app) button[aria-selected="true"] { background: ${mix('accent.default', 22)}; border-color: ${v('accent.default')}; color: ${v('text.ink')}; }
:where(.gm-app) button.gm-primary, :where(.gm-app) button[type="submit"], :where(.gm-app) button[data-primary] {
  background: ${v('accent.default')}; color: ${v('accent.onAccent')}; border-color: ${v('accent.default')}; font-weight: 700; padding: ${S(1.5)} ${S(5)}; }
:where(.gm-app) button.gm-primary:hover:not(:disabled), :where(.gm-app) button[type="submit"]:hover:not(:disabled), :where(.gm-app) button[data-primary]:hover:not(:disabled) {
  background: ${mix('accent.default', 85)}; color: ${v('accent.onAccent')}; }
:where(.gm-app) button + button { margin-left: ${S(1.5)}; }
/* Buttons inside tables and lists are row actions or names: compact, link-like, still one keypress away. */
:where(.gm-app) td button, :where(.gm-main, .gm-side, .gm-title-main) li > button:only-child { font-family: var(--gm-font); text-transform: none; letter-spacing: 0; font-weight: 500; font-size: inherit;
  min-height: 0; padding: 0 ${S(1.5)}; background: transparent; border-color: transparent; color: ${v('accent.default')}; }
:where(.gm-app) td button:hover:not(:disabled), :where(.gm-main, .gm-side, .gm-title-main) li > button:only-child:hover:not(:disabled) { background: ${mix('accent.default', 12)}; border-color: ${mix('accent.default', 50)}; }
:where(.gm-app) td:first-child button:only-child, :where(.gm-app) td:nth-child(2) button:only-child { padding-left: 0; padding-right: 0; }
:where(.gm-app) td:first-child button:only-child:hover, :where(.gm-app) td:nth-child(2) button:only-child:hover { background: transparent; border-color: transparent; text-decoration: underline; }

/* Fields. */
:where(.gm-app) input:not([type=checkbox]):not([type=radio]):not([type=range]), :where(.gm-app) select, :where(.gm-app) textarea {
  font-family: var(--gm-font); font-size: var(--gm-type-md); font-weight: 400; text-transform: none; letter-spacing: 0; line-height: 1.3;
  color: ${v('text.ink')}; background: ${v('surface.bg')}; border: ${HAIR} solid ${v('line.strong')}; border-radius: ${R};
  padding: ${S(1)} ${S(2)}; min-height: var(--gm-row); box-sizing: border-box; transition: border-color ${FAST} linear; }
:where(.gm-app) select { appearance: none; padding-right: ${S(7)}; background-image: ${chevron};
  background-position: calc(100% - ${S(3.5)}) 52%, calc(100% - ${S(2.25)}) 52%; background-size: 5px 5px, 5px 5px; background-repeat: no-repeat; }
:where(.gm-app) input:focus, :where(.gm-app) select:focus, :where(.gm-app) textarea:focus { border-color: ${v('accent.default')}; outline: none; box-shadow: 0 0 0 2px ${mix('accent.default', 30)}; }
:where(.gm-app) input::placeholder, :where(.gm-app) textarea::placeholder { color: ${v('text.muted')}; }
:where(.gm-app) input[type=checkbox], :where(.gm-app) input[type=radio], :where(.gm-app) input[type=range], :where(.gm-app) progress { accent-color: ${v('accent.default')}; }
:where(.gm-app) label { line-height: 1.6; }
:where(.gm-app) label:has(> input:not([type=checkbox]):not([type=radio])), :where(.gm-app) label:has(> select) { display: inline-flex; align-items: center; gap: ${S(2)}; margin: ${S(1)} ${S(4)} ${S(1)} 0;
  font-family: ${DISPLAY}; font-size: var(--gm-type-sm); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: ${v('text.muted')}; }
:where(.gm-app) label:has(> input:not([type=checkbox]):not([type=radio])) > input, :where(.gm-app) label:has(> select) > select { font-family: var(--gm-font); font-size: var(--gm-type-md); text-transform: none; letter-spacing: 0; font-weight: 400; }
:where(.gm-app) label:has(> input[type=checkbox]), :where(.gm-app) label:has(> input[type=radio]) { display: inline-flex; align-items: center; gap: ${S(1.5)}; margin-right: ${S(4)}; cursor: pointer; }

/* Tables: the printed report look; 24 px rows, caps headers, quiet zebra, tabular figures (O6.1.2). */
:where(.gm-app) table { border-collapse: separate; border-spacing: 0; font-size: var(--gm-type-md); margin: ${S(1)} 0 ${S(3)} 0; }
:where(.gm-main) table, :where(.gm-app) .gm-table { min-width: min(100%, ${S(120)}); }
:where(.gm-app) th { text-align: left; font-size: var(--gm-type-sm); font-weight: 700; text-transform: uppercase; letter-spacing: 0.07em; color: ${v('text.muted')};
  padding: ${S(1)} ${S(3)} ${S(1)} ${S(2)}; border-bottom: var(--gm-line-weight-medium) solid ${v('line.strong')}; white-space: nowrap; vertical-align: bottom;
  background: ${v('surface.panel')}; position: sticky; top: 0; z-index: 1; }
:where(.gm-app) td { height: var(--gm-row); padding: 0 ${S(3)} 0 ${S(2)}; border-bottom: ${HAIR} solid ${mix('line.default', 70)}; vertical-align: middle; }
:where(.gm-app) tbody tr:nth-child(even) > td { background: ${mix('surface.raised', 45)}; }
:where(.gm-app) tbody tr:hover > td { background: ${mix('accent.default', 9)}; }
:where(.gm-app) tbody tr[aria-selected="true"] > td, :where(.gm-app) tbody tr[data-me] > td, :where(.gm-app) tbody tr.gm-me > td { background: ${mix('accent.default', 16)}; }
:where(.gm-app) th[align="right"], :where(.gm-app) td[align="right"], :where(.gm-app) th.gm-num, :where(.gm-app) td.gm-num { text-align: right; }
:where(.gm-app) caption { caption-side: top; text-align: left; font-family: ${DISPLAY}; text-transform: uppercase; letter-spacing: 0.06em; color: ${v('text.muted')}; padding-bottom: ${S(1)}; }

/* Lists. */
:where(.gm-main) ul, :where(.gm-main) ol { padding-left: ${S(5)}; margin: ${S(1.5)} 0; }
:where(.gm-main) li { margin: ${S(0.75)} 0; }
:where(.gm-main) li::marker { color: ${v('accent.default')}; }

/* Shared screen classes. */
:where(.gm-app) .gm-line { color: ${v('text.muted')}; }
:where(.gm-app) .gm-warn { color: ${v('state.caution')}; background: ${mix('state.caution', 10)}; border-left: 3px solid ${v('state.caution')}; padding: ${S(1)} ${S(3)}; border-radius: 0 ${R} ${R} 0; }
:where(.gm-app) [role="alert"] { border-left: 3px solid ${v('state.bad')}; background: ${mix('state.bad', 10)}; padding: ${S(1.5)} ${S(3)}; border-radius: 0 ${R} ${R} 0; }
:where(.gm-app) .gm-link { color: ${v('accent.default')}; cursor: pointer; }
:where(.gm-app) .gm-tabs, :where(.gm-app) [role="tablist"] { display: flex; flex-wrap: wrap; gap: 0; border-bottom: ${HAIR} solid ${v('line.strong')}; margin: ${S(2)} 0 ${S(3)}; }
:where(.gm-app) .gm-tabs button, :where(.gm-app) .gm-tab, :where(.gm-app) [role="tab"] { background: transparent; border: 0; border-radius: 0; margin: 0; color: ${v('text.muted')};
  padding: ${S(1.5)} ${S(4)}; border-bottom: 3px solid transparent; margin-bottom: -1px; }
:where(.gm-app) .gm-tabs button:hover:not(:disabled), :where(.gm-app) .gm-tab:hover:not(:disabled), :where(.gm-app) [role="tab"]:hover:not(:disabled) { background: ${mix('accent.default', 8)}; color: ${v('text.ink')}; }
:where(.gm-app) .gm-tabs button[aria-pressed="true"], :where(.gm-app) .gm-tabs button[aria-selected="true"], :where(.gm-app) .gm-tab[aria-selected="true"], :where(.gm-app) .gm-tab[aria-pressed="true"], :where(.gm-app) [role="tab"][aria-selected="true"], :where(.gm-app) .gm-tabs button[aria-current] {
  color: ${v('text.ink')}; border-bottom-color: ${v('accent.default')}; background: transparent; }
:where(.gm-app) .gm-strip { display: flex; flex-wrap: wrap; gap: ${S(2)} ${S(5)}; align-items: baseline; padding: ${S(2)} ${S(3)}; background: ${v('era.lampPanel')};
  border: ${HAIR} solid ${v('line.default')}; border-radius: ${R}; font-family: ${DISPLAY}; letter-spacing: 0.04em; }
:where(.gm-app) .gm-inline { display: inline-flex; gap: ${S(2)}; align-items: center; flex-wrap: wrap; }
:where(.gm-app) [data-screen-waiting] { color: ${v('text.muted')}; font-style: italic; }
:where(.gm-app) .gm-tag, :where(.gm-app) .gm-pill { display: inline-block; font-family: ${DISPLAY}; font-size: var(--gm-type-sm); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase;
  padding: 0 ${S(2)}; border-radius: 999px; border: ${HAIR} solid ${v('line.strong')}; color: ${v('text.muted')}; }
:where(.gm-app) progress { height: ${S(2)}; }

/* Play designer (O3.1): steps on the left, the field in the centre, the selected player on the right. The field is drawn
   in the field tokens; players, routes and blocks in the team and overlay tokens, so it reads on every theme. */
:where(.gm-app) .gm-designer-grid { display: grid; grid-template-columns: minmax(220px, 300px) minmax(0, 1fr) minmax(220px, 300px); gap: ${S(3)}; align-items: start; margin: ${S(2)} 0; }
@media (max-width: 1100px) { :where(.gm-app) .gm-designer-grid { grid-template-columns: minmax(0, 1fr); } }
:where(.gm-app) .gm-designer-centre { min-width: 0; }
:where(.gm-app) .gm-pd-parts ol { padding-left: ${S(5)}; }
:where(.gm-app) .gm-pd-parts li { margin: ${S(2)} 0; }
:where(.gm-app) .gm-pd-parts select, :where(.gm-app) .gm-pd-parts input { display: block; width: 100%; margin-top: ${S(1)}; }
:where(.gm-app) .gm-designer-grid > aside label:has(> input:not([type=checkbox])), :where(.gm-app) .gm-designer-grid > aside label:has(> select), :where(.gm-app) .gm-designer-grid > aside label:has(> textarea) { display: flex; flex-wrap: wrap; margin-right: 0; }
:where(.gm-app) .gm-designer-grid > aside input:not([type=checkbox]), :where(.gm-app) .gm-designer-grid > aside textarea { flex: 1 1 120px; min-width: 0; width: 100%; box-sizing: border-box; }
:where(.gm-app) .gm-pd-hint { display: block; margin-top: ${S(0.5)}; }
:where(.gm-app) .gm-label { font-family: ${DISPLAY}; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: ${v('text.muted')}; }
:where(.gm-app) .gm-pd-howto summary { cursor: pointer; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
:where(.gm-app) .gm-pd-penbar { display: flex; flex-wrap: wrap; gap: ${S(2)} ${S(4)}; align-items: center; margin-bottom: ${S(2)}; }
:where(.gm-app) .gm-pd-status { flex: 1 1 320px; margin: 0; color: ${v('text.ink')}; min-height: 4.2em; display: grid; align-items: center; }
:where(.gm-app) .gm-pd-status > span { grid-area: 1 / 1; }
:where(.gm-app) .gm-pd-status-spacer { visibility: hidden; }
:where(.gm-app) .gm-field { display: block; width: 100%; height: auto; max-height: 72vh; background: ${v('field.surround')}; border: ${HAIR} solid ${v('line.strong')};
  border-radius: ${R}; user-select: none; -webkit-user-select: none; touch-action: none; cursor: crosshair; }
:where(.gm-app) .gm-field[data-pen="move"]:not([data-drawing]) { cursor: default; }
:where(.gm-app) .gm-field text { user-select: none; -webkit-user-select: none; pointer-events: none; }
:where(.gm-app) .gm-field-grass { fill: ${v('field.turf')}; }
:where(.gm-app) .gm-field-line { stroke: ${v('field.lines')}; stroke-width: 0.1; opacity: 0.55; }
:where(.gm-app) .gm-field-los { stroke: ${v('field.scrimmage')}; stroke-width: 0.25; }
:where(.gm-app) .gm-field-hash { stroke: ${v('field.lines')}; stroke-width: 0.2; opacity: 0.8; }
:where(.gm-app) .gm-field-numbers { stroke: ${v('field.numbers')}; stroke-width: 0.2; opacity: 0.5; }
:where(.gm-app) .gm-marker { cursor: pointer; }
:where(.gm-app) .gm-field[data-pen="move"] .gm-marker { cursor: grab; }
:where(.gm-app) .gm-player { fill: ${v('team.home')}; stroke: ${v('field.inkDark')}; stroke-width: 0.1; }
:where(.gm-app) .gm-player.gm-highlight { fill: ${v('state.caution')}; }
:where(.gm-app) .gm-player.gm-selected { fill: ${v('accent.default')}; stroke: ${v('field.inkLight')}; stroke-width: 0.2; }
:where(.gm-app) .gm-line-hit { stroke: transparent; stroke-width: 1.4; pointer-events: stroke; cursor: pointer; }
:where(.gm-app) .gm-field[data-drawing] .gm-line-hit { pointer-events: none; }
:where(.gm-app) .gm-field .gm-line-picked { stroke: ${v('accent.default')}; stroke-width: 0.5; }
:where(.gm-app) .gm-player.gm-ghost { fill-opacity: 0.45; stroke-dasharray: 0.3 0.2; }
:where(.gm-app) .gm-player-letter { fill: ${v('field.inkDark')}; font-weight: 700; font-family: var(--gm-font); }
:where(.gm-app) .gm-route { stroke: ${v('overlay.route')}; stroke-width: 0.3; stroke-linejoin: round; stroke-linecap: round; }
:where(.gm-app) .gm-block { stroke: ${v('overlay.protection')}; stroke-width: 0.35; stroke-linecap: round; }
:where(.gm-app) .gm-motion { stroke: ${v('overlay.assignment')}; stroke-width: 0.25; }
:where(.gm-app) .gm-route.gm-drawing { stroke: ${v('accent.default')}; stroke-width: 0.35; }
:where(.gm-app) .gm-rubber { stroke: ${v('accent.default')}; stroke-width: 0.2; opacity: 0.8; pointer-events: none; }
:where(.gm-app) .gm-arrow-head { fill: ${v('overlay.route')}; }
:where(.gm-app) .gm-block-head { stroke: ${v('overlay.protection')}; stroke-width: 2; }
:where(.gm-app) .gm-look text { fill: ${v('field.cue')}; opacity: 0.75; font-weight: 700; }

:where(.gm-app) .gm-dd-body { display: grid; grid-template-columns: minmax(200px, 280px) minmax(0, 1fr) minmax(220px, 300px); gap: ${S(3)}; align-items: start; }
@media (max-width: 1100px) { :where(.gm-app) .gm-dd-body { grid-template-columns: minmax(0, 1fr); } }
:where(.gm-app) .gm-dd-canvas { display: block; width: 100%; height: auto; max-height: 72vh; user-select: none; -webkit-user-select: none; border: ${HAIR} solid ${v('line.strong')}; border-radius: ${R}; }
:where(.gm-app) .gm-dd-canvas text { user-select: none; -webkit-user-select: none; }
:where(.gm-app) .gm-dd-canvas [data-def] { cursor: pointer; }
.gm-app[data-reduced-motion="true"] *, .gm-app[data-reduced-motion="true"] *::before { transition: none !important; animation: none !important; }
`;
