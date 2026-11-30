// Screen-by-screen screenshots of the real browser build, for the visual overhaul's before/after sets.
//
//   npx tsx scripts/ui/screenshots.ts [--url http://localhost:5173/] [--out DIR] [--start pro-preset|college-origin]
//        [--screens a,b] [--scale 1]
//
// Walks the new-game flow (shooting each step), starts a career with no past, then opens every screen of every
// hub and shoots it at 1440x900 (the side panel's inline width). Writes NN-<screen>.png and index.json to --out.
// Test tooling only; nothing here ships.
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] ? args[i + 1]! : d; };
const URL0 = opt('url', 'http://localhost:5173/');
const OUT = opt('out', 'test-results/screenshots');
const START = opt('start', 'pro-preset');
const ONLY = opt('screens', '').split(',').filter((x) => x.length > 0);
const SCALE = Number(opt('scale', '1'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function launch(): Promise<Browser> {
  try { return await chromium.launch(); } catch (e) {
    if (existsSync('/opt/pw-browsers/chromium')) return chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
    throw e;
  }
}

async function settle(p: Page, ms = 300_000): Promise<void> {
  const t0 = Date.now();
  await sleep(250);
  while (Date.now() - t0 < ms) {
    const busy = await p.evaluate(() => /Working…|Opening .*season|games done|starting the week/i.test(document.body.innerText) || !!document.querySelector('[data-week-progress]'));
    if (!busy) return;
    await sleep(500);
  }
}

async function stable(p: Page, ms = 5000): Promise<void> {
  let last = ''; const t0 = Date.now();
  for (;;) {
    await sleep(250);
    const now = await p.innerText('main').catch(() => '');
    if ((now === last && now.split('\n').length > 1) || Date.now() - t0 > ms) return;
    last = now;
  }
}

const shots: { file: string; label: string }[] = [];
let n = 0;
async function shoot(p: Page, label: string): Promise<void> {
  const file = `${String(++n).padStart(2, '0')}-${label.replace(/[^a-z0-9.-]+/gi, '_')}.png`;
  await p.screenshot({ path: join(OUT, file) });
  shots.push({ file, label });
  console.log(file);
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const b = await launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SCALE });
  await p.goto(URL0);
  await p.waitForSelector('main button', { timeout: 60_000 });
  await sleep(500);
  await shoot(p, 'newgame.coach');
  const inputs = p.locator('main input:not([type=radio])');
  await inputs.nth(0).fill('Sam');
  await inputs.nth(1).fill('Harlan');
  await inputs.nth(2).fill(`shots-${Date.now()}`);
  if (START.includes('preset')) {
    await p.locator('main input[name=ng-way]').nth(1).check();
    const sel = p.locator('main select').last();
    const opts = await sel.locator('option').allInnerTexts();
    const idx = opts.findIndex((o) => (START.startsWith('pro') ? /\(pro,/.test(o) : /\(college,/.test(o)) && /head coach/i.test(o));
    if (idx >= 0) await sel.selectOption({ index: idx });
  } else {
    await p.locator('main select').first().selectOption({ label: START.startsWith('pro') ? 'Pro' : 'College' });
  }
  await shoot(p, 'newgame.coach-filled');
  await p.click("text=Next: the world's past");
  await sleep(300);
  await shoot(p, 'newgame.past');
  await p.check('text=No past: start in 2026');
  await p.selectOption('main select', { label: 'Small' });
  await p.click('text=Play the past');
  await settle(p);
  await shoot(p, 'newgame.review');
  await p.click('text=Keep this world');
  await settle(p);
  await shoot(p, 'newgame.start');
  await p.locator('main button', { hasText: /Start the career/ }).click();
  await p.waitForSelector('.gm-shell', { timeout: 300_000 });
  await settle(p);
  await stable(p);
  await shoot(p, 'career.first');
  const hubs = await p.$$eval('[data-hub]', (els) => els.map((e) => e.getAttribute('data-hub')!));
  for (const hub of hubs) {
    await p.click(`[data-hub="${hub}"]`);
    await sleep(150);
    const ids = await p.$$eval('.gm-screens [data-screen]', (els) => els.map((e) => e.getAttribute('data-screen')!));
    for (const id of ids) {
      if (ONLY.length && !ONLY.includes(id)) continue;
      await p.click(`[data-hub="${hub}"]`);
      await sleep(100);
      const btn = p.locator(`.gm-screens [data-screen="${id}"]`);
      if (!(await btn.count())) continue;
      await btn.click({ timeout: 30_000 }).catch(() => undefined);
      await stable(p);
      await shoot(p, id);
    }
  }
  writeFileSync(join(OUT, 'index.json'), JSON.stringify(shots, null, 1));
  await b.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
