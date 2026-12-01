// Screen open times on a real career save (speed audit, 2026-12-01). Puts the save into the browser build's
// private storage, opens it from the load list, then opens every screen of every hub and times the click to
// the screen's first settled draw (two animation frames after the shell names the screen).
//   npx tsx scripts/perf/screen-times.ts --save /path/Foist.gmsave [--url http://localhost:4173/] [--out file.json]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] ? args[i + 1]! : d; };
const URL0 = opt('url', 'http://localhost:4173/');
const SAVE = opt('save', '');
const OUT = opt('out', 'test-results/screen-times.json');
const name = basename(SAVE, '.gmsave');
const bytes = readFileSync(SAVE);

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--disable-dev-shm-usage', '--js-flags=--max-old-space-size=8000'] });
const p = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
p.on('crash', () => console.log('PAGE CRASHED'));
p.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 200)); });
p.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
// the save is served from dist/__save.bin (copy it there first)
await p.goto(URL0);
await p.evaluate(async (n) => {
  const buf = await (await fetch('/__save.bin')).arrayBuffer();
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('saves', { create: true });
  const h = await dir.getFileHandle(`${n}.gmsave`, { create: true });
  const w = await (h as unknown as { createWritable(): Promise<{ write(b: ArrayBuffer): Promise<void>; close(): Promise<void> }> }).createWritable();
  await w.write(buf); await w.close();
}, name);
await p.reload();
const rows: { what: string; ms: number }[] = [];
const t0 = Date.now();
await p.click(`button:text-is("${name}")`, { timeout: 120_000 });
await p.waitForSelector('.gm-shell', { timeout: 900_000 });
rows.push({ what: 'open save to the office', ms: Date.now() - t0 });
console.log(`open save ${(Date.now() - t0) / 1000} s`);
const hubs = await p.$$eval('[data-hub]', (els) => [...new Set(els.map((e) => e.getAttribute('data-hub')!))]);
for (const hub of hubs) {
  await p.click(`[data-hub="${hub}"]`);
  await p.waitForTimeout(150);
  const screens = await p.$$eval('.gm-screens [data-screen]', (els) => els.map((e) => e.getAttribute('data-screen')!));
  for (const id of screens) {
    await p.click(`[data-hub="${hub}"]`).catch(() => undefined);
    const b = p.locator(`.gm-screens [data-screen="${id}"]`);
    if (!(await b.count())) continue;
    // Time inside the page: the click to the shell naming the screen, then two frames (React has drawn it).
    const ms = await p.evaluate(`(async (sid) => {
      const btn = document.querySelector('.gm-screens [data-screen="' + sid + '"]');
      if (!btn) return -1;
      const t = performance.now();
      btn.click();
      while (document.querySelector('.gm-shell')?.getAttribute('data-screen') !== sid && performance.now() - t < 120000) await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return performance.now() - t;
    })(${JSON.stringify(id)})`) as number;
    rows.push({ what: `${hub} / ${id}`, ms: Math.round(ms) });
    console.log(`${String(Math.round(ms)).padStart(7)} ms  ${hub} / ${id}`);
  }
}
rows.sort((a, b) => b.ms - a.ms);
writeFileSync(OUT, JSON.stringify(rows, null, 1));
await browser.close();
