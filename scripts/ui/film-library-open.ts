// Repro: open a league-film game in the real browser build and time it (thread "Speed up league film loading").
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync, mkdirSync } from 'node:fs';
type Verdict = 'pass' | 'fail' | 'warn' | 'skip';
interface FlowResult { start: string; flow: string; verdict: Verdict; note: string }
const URL0 = process.env.URL0 ?? 'http://localhost:4173/';
const OUT = process.env.OUT ?? '/tmp/claude-0/repro';
mkdirSync(OUT, { recursive: true });
const SIZE = 'Small'; const PAST = 1;
async function rawScan(_p: Page, _s: string, _w: string) { return []; }
async function launch(): Promise<Browser> {
  try { return await chromium.launch(); } catch (e) {
    if (existsSync('/opt/pw-browsers/chromium')) return chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
    throw e;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until no "Working…"/progress line shows, up to `ms`. */
async function settle(p: Page, ms = 300_000): Promise<void> {
  const t0 = Date.now();
  await sleep(250);
  while (Date.now() - t0 < ms) {
    const busy = await p.evaluate(() => /Working…|Opening .*season|games done|starting the week/i.test(document.body.innerText) || !!document.querySelector('[data-week-progress]'));
    if (!busy) return;
    await sleep(500);
  }
}

/** Waits until the main region stops changing (screens render their models after the first paint). */
async function stable(p: Page, ms = 4000): Promise<void> {
  let last = ''; const t0 = Date.now();
  for (;;) {
    await sleep(200);
    const now = await p.innerText('main').catch(() => '');
    if (now === last && now.split('\n').length > 1 || Date.now() - t0 > ms) return;
    last = now;
  }
}

async function snapshot(p: Page): Promise<string> {
  return p.evaluate(() => {
    const pick = (s: string) => Array.from(document.querySelectorAll(s)).map((e) => (e as HTMLElement).innerText).join('\n');
    const vals = Array.from(document.querySelectorAll('main input, main select, main textarea')).map((e) => {
      const i = e as HTMLInputElement; return i.type === 'checkbox' || i.type === 'radio' ? String(i.checked) : i.value;
    }).join('|');
    return [pick('.gm-top'), pick('main'), pick('.gm-side'), pick('.gm-status'), vals, document.querySelector('.gm-shell')?.getAttribute('data-screen') ?? ''].join('\n#\n');
  });
}

async function newCareer(p: Page, start: string, errors: string[]): Promise<FlowResult[]> {
  const out: FlowResult[] = [];
  await p.goto(URL0);
  await p.waitForSelector('main button', { timeout: 60_000 });
  const inputs = p.locator('main input:not([type=radio])');
  await inputs.nth(0).fill('Test');
  await inputs.nth(1).fill(start.replace(/-/g, ''));
  await inputs.nth(2).fill(`ct-${start}`);
  if (start.includes('preset')) {
    await p.locator('main input[name=ng-way]').nth(1).check();
    const sel = p.locator('main select').last();
    const opts = await sel.locator('option').allInnerTexts();
    const want = opts.findIndex((o) => (start.startsWith('pro') ? /\(pro,/.test(o) : /\(college,/.test(o)) && /head coach/i.test(o));
    const idx = want >= 0 ? want : opts.findIndex((o) => (start.startsWith('pro') ? /\(pro,/.test(o) : /\(college,/.test(o)));
    if (idx >= 0) await sel.selectOption({ index: idx });
    out.push({ start, flow: 'newgame.preset', verdict: idx >= 0 ? 'pass' : 'fail', note: idx >= 0 ? opts[idx]! : `no ${start} preset in ${opts.join('; ')}` });
  } else {
    const level = p.locator('main select').first();
    await level.selectOption({ label: start.startsWith('pro') ? 'Pro' : 'College' });
  }
  await p.click("text=Next: the world's past");
  await p.selectOption('main select', { label: SIZE });
  // The length choices load from the worker; the custom length is clamped to them, so wait for them first.
  await p.waitForSelector('main input[name=ng-length]', { timeout: 60_000 });
  if (PAST > 0) { await p.fill('[data-testid=ng-seasons]', String(PAST)); await sleep(300); } else await p.check('text=No past: start in 2026');
  await p.click('text=Play the past');
  // A played past can take minutes: wait for the review, not only for the busy lines to clear.
  await p.waitForSelector('[data-testid=ng-review]', { timeout: 1_800_000 });
  await settle(p);
  const look = await p.innerText('main');
  out.push({ start, flow: 'newgame.past', verdict: /World code/.test(look) ? 'pass' : 'fail', note: look.split('\n').find((l) => /seasons played/.test(l)) ?? look.slice(0, 200) });
  // The review tabs: each must change what is shown.
  for (const tab of ['Seasons', 'Teams', 'Coaches', 'Hall of Fame', 'Legends']) {
    const before = await p.innerText('main');
    await p.click(`main button:has-text("${tab}")`);
    await sleep(300);
    const after = await p.innerText('main');
    out.push({ start, flow: `newgame.review.${tab}`, verdict: after !== before || tab === 'Seasons' ? 'pass' : 'warn', note: after !== before ? 'view changed' : 'no visible change (empty past?)' });
    await rawScan(p, start, `newgame.review.${tab}`);
    await p.screenshot({ path: `${OUT}/review-${start}-${tab.replace(/\W+/g, '-').toLowerCase()}.png`, fullPage: true }).catch(() => {});
  }
  // A legends page of a team with history lines (the first champion of the Seasons tab), checked for raw keys.
  if (PAST > 0) {
    await p.click('main button:has-text("Seasons")');
    const champ = p.locator('[data-testid=ng-seasons-table] button.gm-link').first();
    if (await champ.count()) {
      await champ.click(); await sleep(800);
      await rawScan(p, start, 'newgame.legends.team-page');
      await p.screenshot({ path: `${OUT}/review-${start}-legends-page.png`, fullPage: true }).catch(() => {});
    }
  }
  await p.click('text=Keep this world');
  await settle(p);
  const startBtn = p.locator('main button', { hasText: /Start the career/ });
  if (!(await startBtn.count())) {
    out.push({ start, flow: 'newgame.start', verdict: 'fail', note: (await p.innerText('main')).slice(0, 300) });
    return out;
  }
  const t0 = Date.now();
  await startBtn.click();
  await p.waitForSelector('.gm-shell', { timeout: 300_000 }).catch(() => undefined);
  await settle(p);
  const ok = await p.locator('.gm-shell').count();
  out.push({ start, flow: 'newgame.start', verdict: ok ? 'pass' : 'fail', note: ok ? `career root in ${Math.round((Date.now() - t0) / 1000)} s` : (await p.innerText('body')).slice(0, 300) });
  if (errors.length) out.push({ start, flow: 'newgame.errors', verdict: 'warn', note: errors.splice(0).join(' | ').slice(0, 400) });
  return out;
}


const b = await launch();
const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
const errors: string[] = [];
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
p.on('pageerror', (e) => errors.push(String(e)));
console.log(JSON.stringify(await newCareer(p, 'pro-preset', errors)));
await p.click('[data-hub="film"]'); await sleep(200);
await p.click('.gm-screens [data-screen="film.library"]'); await stable(p);
await p.screenshot({ path: `${OUT}/list.png` });
for (let i = 0; i < 3; i++) {
  const t0 = Date.now();
  await p.locator('main [data-watch-game]').nth(i).click();
  let state = 'loading';
  while (Date.now() - t0 < Number(process.env.CAP ?? 90000)) {
    await sleep(100);
    if (await p.locator('[data-library-error]').count()) { state = 'error: ' + await p.innerText('[data-library-error]'); break; }
    if (!(await p.locator('[data-library-loading]').count())) { state = 'opened'; break; }
  }
  console.log('open', i, state, Date.now() - t0, 'ms');
  await p.screenshot({ path: `${OUT}/open-${i}.png` });
  await p.click('main [data-library-back]'); await stable(p);
}
console.log('errors', errors.slice(0, 5).join(' | '));
await b.close();
