// The title and new-game screens (before a career opens): a program-cover band over a turf ground.
// Tokens only (O6.2.1 lint). Classic overhaul, MA-84.
import { v } from '../tokens/index.ts';
import { mix, stripe } from './appCss.ts';

const S = (n: number) => `calc(var(--gm-space) * ${n})`;

/** Yard lines every 5 yards, drawn faintly across the turf band. */
const yardLines = `repeating-linear-gradient(to right, ${mix('field.lines', 16)} 0 2px, transparent 2px ${S(16)})`;

export const TITLE_CSS = `
.gm-title { min-height: 100vh; background: ${v('surface.bg')}; font-size: var(--gm-type-md); line-height: 1.45; }
.gm-title-band { position: relative; padding: ${S(10)} ${S(6)} calc(${S(8)} + 6px); text-align: center; overflow: hidden;
  background: ${stripe(6)} bottom / 100% 6px no-repeat, ${yardLines}, linear-gradient(to bottom, ${mix('field.surround', 90)}, ${v('field.turf')}); }
.gm-title-band::after { content: ""; position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse 70% 90% at 50% 0%, ${mix('era.grainLight', 10)}, transparent 70%); }
.gm-title-mark { display: inline-flex; align-items: center; gap: ${S(4)}; position: relative; z-index: 1; }
.gm-title-mark h1 { margin: 0; font-size: calc(var(--gm-type-xl) * 2.6); color: ${v('field.lines')}; letter-spacing: 0.06em;
  text-shadow: 0 3px 0 ${mix('field.shadow', 55)}, 0 0 ${S(6)} ${mix('field.shadow', 40)}; }
.gm-title-ball { width: 54px; height: 32px; border-radius: 50%; background: ${v('field.ball')}; transform: rotate(-22deg); position: relative;
  box-shadow: inset 0 -5px 0 ${mix('field.shadow', 35)}, 0 3px 0 ${mix('field.shadow', 45)}; }
.gm-title-ball::before { content: ""; position: absolute; left: 14px; right: 14px; top: 15px; height: 2px; background: ${v('field.ballEdge')}; }
.gm-title-ball::after { content: ""; position: absolute; left: 18px; right: 18px; top: 10px; height: 12px;
  background: repeating-linear-gradient(to right, ${v('field.ballEdge')} 0 2px, transparent 2px 6px); }
.gm-title-tag { position: relative; z-index: 1; margin: ${S(3)} 0 0; font-family: var(--gm-font-display); font-size: var(--gm-type-lg); font-weight: 600;
  text-transform: uppercase; letter-spacing: 0.22em; color: ${mix('field.lines', 85)}; }
.gm-title-main { max-width: ${S(240)}; margin: 0 auto; padding: ${S(8)} ${S(6)} ${S(12)}; }
.gm-title-main > section, .gm-title-main > div > section { background: ${v('surface.panel')}; border: var(--gm-line-weight-hair) solid ${v('line.default')};
  border-radius: var(--gm-radius); padding: ${S(3)} ${S(6)} ${S(5)}; margin: 0 0 ${S(5)}; position: relative;
  box-shadow: 0 ${S(1)} ${S(6)} ${mix('field.shadow', 35)}; background-image: ${stripe(4)}; background-size: 100% 4px; background-repeat: no-repeat; }
.gm-title-main > section > h2, .gm-title-main > div > section > h2 { font-size: var(--gm-type-xl); margin-top: ${S(4)}; }

`;

/** The new-game step list: numbered chevrons like a down-and-distance marker. */
export const STEPS_CSS = `
.gm-app .gm-steps { display: flex; flex-wrap: wrap; gap: calc(var(--gm-space) * 1.5); margin: calc(var(--gm-space) * 2) 0 calc(var(--gm-space) * 4); padding: 0; list-style: none; }
.gm-app .gm-steps li { display: inline-flex; align-items: center; gap: calc(var(--gm-space) * 2); margin: 0; padding: calc(var(--gm-space) * 1) calc(var(--gm-space) * 4) calc(var(--gm-space) * 1) calc(var(--gm-space) * 1.5);
  font-family: var(--gm-font-display); font-weight: 600; font-size: var(--gm-type-md); text-transform: uppercase; letter-spacing: 0.06em; color: ${v('text.muted')};
  background: ${v('surface.raised')}; border-radius: var(--gm-radius); }
.gm-app .gm-steps li b { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 3px; background: ${v('era.lampPanel')}; color: ${v('era.segmentOn')}; font-weight: 700; }
.gm-app .gm-steps li[aria-current="step"] { color: ${v('accent.onAccent')}; background: ${v('accent.default')}; }
.gm-app .gm-steps li[aria-current="step"] b { background: ${v('accent.onAccent')}; color: ${v('accent.default')}; }
`;
