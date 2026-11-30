// Contact sheet of the field view: one fixture play drawn at several ticks with marker shapes and with ink
// figures, in the Classic theme, for the visual overhaul's before/after screenshots. Test tooling only.
//
//   npx tsx scripts/ui/field-sheet.ts [--out DIR]
//
// Bundles a tiny page with esbuild, renders it in the pre-installed Chromium and writes PNGs.
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const OUT = resolve(at >= 0 && args[at + 1] ? args[at + 1]! : 'test-results/field-sheet');
mkdirSync(OUT, { recursive: true });

const ENTRY = `
import { FieldRenderer, fieldPalette, resolveTeamColours } from './packages/app-ui/src/field-view/index.ts';
import { fixturePlay, FORMATIONS, PRO } from './packages/app-ui/test/field-view/fixtures.ts';
const pal = fieldPalette('classic', 'none', 'grass');
import { resolveColours, tokenValue } from './packages/app-ui/src/tokens/tokens.ts';
const b = resolveColours('classic');
const home = tokenValue(b, 'team.home'), away = tokenValue(b, 'team.away');
const teams = { home: { primary: '#1f3352', alternate: '#f0a830' }, away: { primary: away, alternate: home } };
const colours = resolveTeamColours(teams.home, teams.away, { palette: pal });
console.log(JSON.stringify(colours));
import { drawFigure, uniformFor } from './packages/app-ui/src/field-view/figures.ts';
(window as any).poses = (w: number, h: number) => {
  const c = document.getElementById('c') as HTMLCanvasElement;
  c.width = w * 2; c.height = h * 2; c.style.width = w + 'px'; c.style.height = h + 'px';
  const ctx = c.getContext('2d')!; ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.fillStyle = pal.turf; ctx.fillRect(0, 0, w, h);
  const kits = [uniformFor('#1f3352', '#1f3352', pal), uniformFor(pal.lines, '#ef7559', pal)];
  const poses = ['stance', 'threePoint', 'run', 'sprint', 'backpedal', 'shuffle', 'engaged', 'carry', 'throw', 'catch', 'down'];
  poses.forEach((p, i) => [0, 1].forEach((k) => [0, 0.25, 0.5].forEach((st, j) => {
    const x = 60 + (i % 6) * 150 + j * 40, y = 70 + Math.floor(i / 6) * 260 + k * 110;
    drawFigure(ctx as any, { x, y, r: 16, bodyRad: -Math.PI / 2, headRad: -Math.PI / 2, pose: p as any, stride: st, action: st * 1.6, uniform: kits[k]!, shadow: pal.shadow, ball: pal.ball, ballEdge: pal.ballEdge });
    if (j === 0 && k === 0) { ctx.fillStyle = pal.lines; ctx.font = '12px sans-serif'; ctx.fillText(p, x - 20, y - 40); }
  })));
};
(window as any).shoot = (figures: string, zoom: string, tick: number, formation: number, w: number, h: number) => {
  const play = fixturePlay({ formation: FORMATIONS[formation], layout: 1 });
  const r = new FieldRenderer(play, PRO, { mode: 'film', orientation: 'offenseUp', zoom: zoom as any, userSide: 0, colours, palette: pal, figures: figures as any, teams });
  const c = document.getElementById('c') as HTMLCanvasElement;
  c.width = w * 2; c.height = h * 2; c.style.width = w + 'px'; c.style.height = h + 'px';
  r.resize(w, h, tick); r.update(tick, 0);
  const ctx = c.getContext('2d')!; ctx.setTransform(2, 0, 0, 2, 0, 0); r.draw(ctx as any);
};
`;

async function main(): Promise<void> {
  const res = await build({ stdin: { contents: ENTRY, loader: 'ts', resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife', platform: 'browser' });
  const js = res.outputFiles[0]!.text;
  const html = `<!doctype html><html><body style="margin:0;background:#000"><canvas id="c"></canvas><script>${js}</script></body></html>`;
  const browser = await chromium.launch(existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] } : {});
  const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  const shots: [string, string, string, number, number][] = [
    ['presnap', 'tight', 'markers', -1, 0], ['presnap', 'tight', 'ink', -1, 0],
    ['throw', 'tight', 'markers', 14, 0], ['throw', 'tight', 'ink', 14, 0],
    ['catch', 'wide', 'ink', 25, 0], ['tackle', 'wide', 'ink', 34, 0],
    ['shotgun', 'wide', 'ink', 5, 1], ['all22', 'full', 'ink', 5, 0], ['wide-markers', 'wide', 'markers', 5, 1],
  ];
  {
    const z = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 2 });
    await z.setContent(html);
    await z.evaluate(() => (window as any).poses(960, 600));
    writeFileSync(join(OUT, 'poses.png'), await z.screenshot());
    await z.close();
  }
  for (const [name, zoom, figures, tick, formation] of shots) {
    await page.evaluate(([f, z, t, fo]) => (window as any).shoot(f, z, t, fo, 960, 600), [figures, zoom, tick, formation] as const);
    const file = join(OUT, `${name}-${figures}.png`);
    writeFileSync(file, await page.locator('#c').screenshot());
    if (name === 'presnap' || name === 'throw' || name === 'catch') {
      const z = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 3 });
      await z.setContent(html);
      await z.evaluate(([f, zz, t, fo]) => (window as any).shoot(f, zz, t, fo, 960, 600), [figures, 'tight', tick, formation] as const);
      writeFileSync(join(OUT, `${name}-${figures}-close.png`), await z.screenshot({ clip: { x: 300, y: name === 'presnap' ? 230 : 0, width: 360, height: 200 } }));
      await z.close();
    }
    console.log(file);
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
