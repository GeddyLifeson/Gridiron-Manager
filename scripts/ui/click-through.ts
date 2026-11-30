// Full app click-through (Marlon 2026-11-29: "test every system and every button and screen").
// Drives the real browser build through the new-game flow, opens every screen of every hub, clicks every
// enabled control on each screen and records whether it did anything, plays the season week by week,
// runs the offseason into the next season, and reloads the save to check it round-trips.
//
// Run:  npx tsx scripts/ui/click-through.ts [--url http://localhost:5173/] [--starts college-origin,pro-preset]
//       [--weeks 30] [--out test-results/click-through] [--no-buttons] [--no-season] [--size Standard] [--past 5]
// Needs the dev server (npm run dev) or any served build at --url. Writes report.md and report.json to --out.
// Nothing here ships; it is test tooling (Q1.5.3 route crawl, extended to controls and flows).
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Verdict = 'pass' | 'fail' | 'warn' | 'skip';
interface ControlResult { label: string; kind: string; verdict: Verdict; note: string }
interface ScreenResult { start: string; hub: string; id: string; title: string; verdict: Verdict; note: string; textChars: number; controls: ControlResult[]; errors: string[] }
interface FlowResult { start: string; flow: string; verdict: Verdict; note: string }

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] ? args[i + 1]! : d; };
const URL0 = opt('url', 'http://localhost:5173/');
const OUT = opt('out', 'test-results/click-through');
const STARTS = opt('starts', 'college-origin,pro-preset').split(',');
const WEEKS = Number(opt('weeks', '40'));
const BUTTONS = !args.includes('--no-buttons');
const SEASON = !args.includes('--no-season');
const MAX_CONTROLS = Number(opt('max-controls', '60'));
// --size Small|Standard|Full and --past N (seasons; 0 = no past): the world the new game builds. A standard world has
// the lower college division the "seat team is not in the competition" blocker came from (2026-11-30), so run it too.
const SIZE = opt('size', 'Small');
const PAST = Number(opt('past', '0'));
// --screens a,b: crawl only these screen ids (a quick recheck of a few screens).
// --open-timeout ms: how long a screen may take to open (default 30 s); a slower open is a WARN with its time.
const OPEN_MS = Number(opt('open-timeout', '30000'));
const ONLY = opt('screens', '').split(',').filter((x) => x.length > 0);
// --after a,b: screens opened again after the season flow (default the film screens, which fill from games).
const AFTER = opt('after', 'film.viewer,film.cutups,film.grades,film.tagging').split(',').filter((x) => x.length > 0);
// --past N: play N seasons of the past in the new-game flow (default 0, "No past"), so history lines exist to check.
const PAST = Number(opt('past', '0'));

/**
 * Raw ids and text keys in what the player reads (Marlon 2026-11-30: "awards.line.record", "college_top", "title won").
 * A dotted key of three or more parts, a snake_case id, or an unfilled {slot}. Code blocks, inputs and URLs are left out.
 */
const RAW_KEY = /\b[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*)+\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\{[a-zA-Z_]+\}/g;
const rawHits: { start: string; where: string; hits: string[] }[] = [];
async function rawScan(p: Page, start: string, where: string): Promise<string[]> {
  const text = await p.evaluate(() => {
    const root = document.querySelector('main') ?? document.body;
    const clone = root.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('code, pre, input, textarea, script, style, [data-raw-ok]').forEach((e) => e.remove());
    return clone.innerText;
  }).catch(() => '');
  const clean = text.replace(/https?:\/\/\S+/g, '');
  // Each hit with a little of the line around it, so the screen part that shows it can be found.
  // The glossary runs a definition's last word into the next term ("side.academic"): one-dot hits there are not keys.
  const real = (m: RegExpMatchArray) => !(where === 'school.glossary' && /^[a-z]+\.[a-z]+$/.test(m[0]));
  const hits = [...new Set([...clean.matchAll(RAW_KEY)].filter(real).map((m) => `${m[0]} [${clean.slice(Math.max(0, m.index! - 30), m.index! + m[0].length + 20).replace(/\s+/g, ' ')}]`))].slice(0, 20);
  if (hits.length) rawHits.push({ start, where, hits });
  return hits;
}

// Controls that move the career (tested in the season flow, not during the screen crawl), or leave it.
const FLOW_CONTROL = /^(advance|advance to it|play the game|start the offseason|run the offseason|let the staff|delegate|quit|new career|load|delete)/i;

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

async function listScreens(p: Page): Promise<{ hub: string; id: string; title: string }[]> {
  const hubs = await p.$$eval('[data-hub]', (els) => els.map((e) => e.getAttribute('data-hub')!));
  const all: { hub: string; id: string; title: string }[] = [];
  for (const hub of hubs) {
    await p.click(`[data-hub="${hub}"]`);
    await sleep(150);
    const ss = await p.$$eval('.gm-screens [data-screen]', (els) => els.map((e) => ({ id: e.getAttribute('data-screen')!, title: (e as HTMLElement).innerText.replace(/^\S\s*/, '').trim() })));
    for (const s of ss) all.push({ hub, ...s });
  }
  return all;
}

/** Screens that took more than 5 s to open (the hub click to a settled screen), reported as flows. */
const slowOpens: { id: string; ms: number }[] = [];

async function goScreen(p: Page, hub: string, id: string): Promise<boolean> {
  const cur = await p.getAttribute('.gm-shell', 'data-screen');
  if (cur === id) return true;
  await p.click(`[data-hub="${hub}"]`);
  await sleep(100);
  const b = p.locator(`.gm-screens [data-screen="${id}"]`);
  if (!(await b.count())) return false;
  const t0 = Date.now();
  await b.click({ timeout: OPEN_MS });
  await stable(p);
  const ms = Date.now() - t0;
  if (ms > 5000) slowOpens.push({ id, ms });
  return (await p.getAttribute('.gm-shell', 'data-screen')) === id;
}

async function classify(p: Page): Promise<{ verdict: Verdict; note: string; chars: number }> {
  const main = await p.innerText('main');
  const body = main.split('\n').slice(1).join('\n').trim();
  const missing = await p.$$eval('main [data-binding-missing]', (els) => els.map((e) => e.getAttribute('data-binding-missing')));
  if (/Its package has not been merged yet/.test(body)) return { verdict: 'fail', note: 'placeholder: no route source', chars: body.length };
  if (await p.locator('main [data-screen-waiting]').count()) return { verdict: 'pass', note: `waiting: ${body.split('\n')[0]!.slice(0, 120)}`, chars: body.length };
  if (/This screen needs /.test(body)) return { verdict: 'warn', note: body.match(/This screen needs [^.]*/)![0], chars: body.length };
  if (missing.length) return { verdict: 'fail', note: `binding missing: ${missing.join(', ')}`, chars: body.length };
  const bad = /\b(undefined|NaN|null|\[object Object\]|could not|failed|threw)\b|Error:/;
  if (bad.test(body)) return { verdict: 'warn', note: `text: ${(body.match(new RegExp(`.{0,60}(${bad.source}).{0,60}`)) ?? [''])[0]}`, chars: body.length };
  if (body.length < 40) return { verdict: 'warn', note: `nearly empty: "${body.replace(/\n/g, ' / ')}"`, chars: body.length };
  return { verdict: 'pass', note: 'renders', chars: body.length };
}

/** The first line of a failed click, plus Playwright's reason (what intercepts the pointer, or what it waited on last). */
function clickReason(e: Error): string {
  const lines = e.message.split('\n');
  const why = lines.filter((l) => /intercepts pointer|not visible|not enabled|not stable|outside of the viewport/.test(l)).pop();
  return `${lines[0]}${why ? ` / ${why.replace(/\x1b\[[0-9;]*m/g, '').trim()}` : ''}`;
}

/** Shows (true) or hides (false) the side panel with its own toggle; no-op when the panel is already that way or absent. */
async function setSidePanel(p: Page, show: boolean): Promise<void> {
  const b = p.locator(`[data-side-toggle="${show ? 'show' : 'hide'}"]`);
  if (await b.count()) await b.first().click({ timeout: 5000 }).catch(() => undefined);
}

async function sidePanelToggle(p: Page, start: string): Promise<FlowResult> {
  const side = () => p.locator('.gm-side').count();
  if (!(await side())) return { start, flow: 'side-panel.toggle', verdict: 'warn', note: 'no side panel on this screen' };
  if (!(await p.locator('[data-side-toggle="hide"]').count())) return { start, flow: 'side-panel.toggle', verdict: 'fail', note: 'side panel has no Hide button' };
  await setSidePanel(p, false);
  const hidden = (await side()) === 0;
  await setSidePanel(p, true);
  const back = (await side()) > 0;
  return { start, flow: 'side-panel.toggle', verdict: hidden && back ? 'pass' : 'fail', note: `hide ${hidden ? 'removes' : 'did not remove'} the panel; show ${back ? 'brings it back' : 'did not bring it back'}` };
}

async function crawlControls(p: Page, hub: string, id: string, errors: string[]): Promise<ControlResult[]> {
  const res: ControlResult[] = [];
  const describe = () => p.$$eval('main button, main select, main input, main textarea, main a[href]', (els) => els.map((e) => {
    const h = e as HTMLInputElement;
    const label = (h.innerText || h.getAttribute('aria-label') || h.title || h.name || h.placeholder || h.value || '').trim().replace(/\s+/g, ' ').slice(0, 70);
    return { tag: e.tagName.toLowerCase(), type: h.type ?? '', label, disabled: !!h.disabled || h.getAttribute('aria-disabled') === 'true', cmd: e.getAttribute('data-command') ?? '' };
  }));
  const list = await describe();
  const seen = new Map<string, number>();
  for (let i = 0; i < list.length && res.length < MAX_CONTROLS; i++) {
    const c = list[i]!;
    const key = `${c.tag}:${c.label}`;
    const n = (seen.get(key) ?? 0) + 1; seen.set(key, n);
    if (n > 2) continue; // repeated rows (one per player): two samples are enough
    const label = `${c.label || '(no label)'}${c.cmd ? ` [${c.cmd}]` : ''}`;
    const kind = c.tag === 'input' ? `input:${c.type}` : c.tag;
    if (c.disabled) { res.push({ label, kind, verdict: 'skip', note: 'disabled' }); continue; }
    if (FLOW_CONTROL.test(c.label)) { res.push({ label, kind, verdict: 'skip', note: 'career flow control: tested in the season flow' }); continue; }
    if (!(await goScreen(p, hub, id))) { res.push({ label, kind, verdict: 'fail', note: 'could not return to the screen' }); break; }
    // Find the control again by tag and label (an earlier click, such as a theme change, can shift the indexes).
    const find = async (): Promise<number> => {
      const nowList = await describe();
      return nowList[i] && `${nowList[i]!.tag}:${nowList[i]!.label}` === key ? i
        : nowList.findIndex((x, k) => `${x.tag}:${x.label}` === key && nowList.slice(0, k + 1).filter((y) => `${y.tag}:${y.label}` === key).length === n);
    };
    let at = await find();
    if (at < 0 && id !== 'office.today') {
      // A tab or filter clicked earlier can hide it: leave the screen and come back to start from its first view.
      await goScreen(p, 'office', 'office.today');
      if (await goScreen(p, hub, id)) at = await find();
    }
    if (at < 0) { res.push({ label, kind, verdict: 'warn', note: 'control gone after re-render' }); continue; }
    const el = p.locator('main button, main select, main input, main textarea, main a[href]').nth(at);
    if (!(await el.count())) { res.push({ label, kind, verdict: 'warn', note: 'control gone after re-render' }); continue; }
    if (await el.isDisabled().catch(() => false)) { res.push({ label, kind, verdict: 'skip', note: 'disabled after an earlier click' }); continue; }
    const before = await snapshot(p);
    const errN = errors.length;
    try {
      if (c.tag === 'select') {
        const opts = await el.locator('option').count();
        if (opts < 2) { res.push({ label, kind, verdict: 'skip', note: 'one option' }); continue; }
        const curIdx = await el.evaluate((s) => (s as HTMLSelectElement).selectedIndex);
        await el.selectOption({ index: curIdx === opts - 1 ? 0 : opts - 1 }, { timeout: 3000 });
      } else if (c.tag === 'input' && (c.type === 'checkbox' || c.type === 'radio')) {
        await el.click({ timeout: 3000 });
      } else if (c.tag === 'input' && c.type === 'range') {
        // A slider cannot be typed into: move it to its other end with the keyboard, as a user would.
        await el.focus({ timeout: 3000 });
        const atMax = await el.evaluate((n) => (n as HTMLInputElement).value === (n as HTMLInputElement).max);
        await el.press(atMax ? 'Home' : 'End');
      } else if (c.tag === 'input' || c.tag === 'textarea') {
        await el.fill(c.type === 'number' ? '3' : 'ct', { timeout: 3000 });
        await el.press('Enter').catch(() => undefined);
      } else {
        await el.click({ timeout: 3000 });
      }
    } catch (e) { res.push({ label, kind, verdict: 'fail', note: `click failed: ${clickReason(e as Error)}` }); continue; }
    await sleep(300);
    await settle(p, 60_000);
    const after = await snapshot(p);
    const newErr = errors.slice(errN);
    const screenNow = await p.getAttribute('.gm-shell', 'data-screen').catch(() => null);
    if (newErr.length) res.push({ label, kind, verdict: 'fail', note: `error: ${newErr.join(' | ').slice(0, 200)}` });
    else if (screenNow === null) res.push({ label, kind, verdict: 'fail', note: 'shell gone (crash?)' });
    else if (after === before) res.push({ label, kind, verdict: 'warn', note: 'no visible change' });
    else res.push({ label, kind, verdict: 'pass', note: screenNow !== id ? `opened ${screenNow}` : 'changed the view' });
    if (screenNow === null) break;
  }
  return res;
}

async function seasonPanel(p: Page): Promise<{ record: string; stage: string; last: string; over: boolean; standings: string }> {
  return p.evaluate(() => ({
    record: (document.querySelector('[data-record]') as HTMLElement | null)?.innerText ?? '',
    stage: (document.querySelector('.gm-badge') as HTMLElement | null)?.innerText ?? '',
    last: (document.querySelector('[data-last-result]') as HTMLElement | null)?.innerText ?? '',
    over: !!document.querySelector('[data-season-over]'),
    standings: (document.querySelector('[data-standings]') as HTMLElement | null)?.innerText ?? '',
  }));
}

/** Plays the season: advance, let the staff call each game, until the season ends; then the offseason. */
async function playYear(p: Page, start: string, errors: string[], flows: FlowResult[]): Promise<void> {
  let games = 0; let advances = 0; let stuck = 0;
  const firstRecord = (await seasonPanel(p)).record;
  for (let w = 0; w < WEEKS * 3 && advances < WEEKS * 4; w++) {
    const s = await seasonPanel(p);
    if (s.over) break;
    const before = await snapshot(p);
    const mode = await p.getAttribute('.gm-shell', 'data-mode');
    const del = p.locator('[data-delegate]');
    if (await del.count()) {
      await del.click(); games++;
    } else if (mode === 'gameday') {
      // The console is open with a live game: hand it to the staff if offered, else finish it.
      const hand = p.locator('main button', { hasText: /staff|delegate|sim/i });
      if (await hand.count()) await hand.first().click();
      else { flows.push({ start, flow: 'season.gameday', verdict: 'fail', note: 'game day console with no way to hand off or finish' }); break; }
    } else {
      await goScreen(p, 'office', 'office.today');
      const adv = p.locator('main button', { hasText: /^Advance/ });
      if (await adv.count()) await adv.first().click(); else await p.keyboard.press('Space');
      advances++;
    }
    await settle(p);
    const after = await snapshot(p);
    const s1 = await seasonPanel(p);
    process.stdout.write(`${start} season step ${w}: ${s1.stage} ${s1.record} ${s1.last}\n`);
    if (after === before) { stuck++; if (stuck > 3) { flows.push({ start, flow: 'season.advance', verdict: 'fail', note: `stuck at ${s.stage}, record ${s.record}` }); break; } } else stuck = 0;
  }
  const end = await seasonPanel(p);
  flows.push({ start, flow: 'season.play', verdict: end.over ? 'pass' : 'fail', note: `${games} games handed to staff, ${advances} advances; ${firstRecord} -> ${end.record}; ${end.stage}; ${end.last}` });
  flows.push({ start, flow: 'season.standings-move', verdict: /\b[1-9]\d*\b/.test(end.standings.replace(/Team.*\n/, '')) ? 'pass' : 'fail', note: end.standings.split('\n').slice(0, 3).join(' / ') });
  await filmFlow(p, start, flows);
  if (!end.over) return;
  const off = p.locator('[data-offseason]');
  if (!(await off.count())) { flows.push({ start, flow: 'offseason.button', verdict: 'fail', note: 'season over but no offseason button' }); return; }
  const year0 = await p.innerText('.gm-top');
  const t0 = Date.now();
  // The last week's world step can hold the main thread after the panel shows "season over": wait it out.
  await settle(p, 900_000);
  const clickWait = Date.now();
  await off.click({ timeout: 600_000 });
  flows.push({ start, flow: 'offseason.button', verdict: Date.now() - clickWait > 30_000 ? 'warn' : 'pass', note: `clickable after ${Math.round((Date.now() - clickWait) / 1000)} s` });
  await settle(p, 900_000);
  const year1 = await p.innerText('.gm-top').catch(() => '');
  const s2 = await seasonPanel(p);
  flows.push({ start, flow: 'offseason.next-season', verdict: year1 !== year0 && !s2.over ? 'pass' : 'fail', note: `${Math.round((Date.now() - t0) / 1000)} s; top bar "${year0.replace(/\n/g, ' ')}" -> "${year1.replace(/\n/g, ' ')}"; record ${s2.record}` });
  if (errors.length) flows.push({ start, flow: 'season.errors', verdict: 'fail', note: errors.splice(0).join(' | ').slice(0, 600) });
}

/**
 * The film hub after the season's games (the staff ran them, so they are filed with drawn paths): each screen must
 * show the club's games and each film button must change the room (a tag, a regrade, a correction, a reel, a bust).
 */
async function filmFlow(p: Page, start: string, flows: FlowResult[]): Promise<void> {
  const step = async (flow: string, run: () => Promise<string | null>) => {
    try { const fail = await run(); flows.push({ start, flow, verdict: fail ? 'fail' : 'pass', note: fail ?? 'changed the film room' }); }
    catch (e) { flows.push({ start, flow, verdict: 'fail', note: (e as Error).message.split('\n')[0]! }); }
  };
  const main = () => p.innerText('main');
  await step('film.viewer.games', async () => {
    if (!(await goScreen(p, 'film', 'film.viewer'))) return 'could not open film.viewer';
    const watch = p.locator('main [data-watch-game]');
    if (!(await watch.count())) return `no game on film: ${(await main()).slice(0, 200)}`;
    await watch.first().click(); await stable(p);
    return (await p.locator('main [data-testid="film-canvas"]').count()) ? null : 'watch did not open the viewer';
  });
  await step('film.viewer.note', async () => {
    const note = p.locator('main [data-film-note]');
    if (!(await note.count())) return 'no note field';
    await note.fill('ct note'); await p.click('main [data-save-note]'); await sleep(200);
    return /Note saved/.test(await main()) ? null : 'note not saved';
  });
  await step('film.tagging.tag', async () => {
    if (!(await goScreen(p, 'film', 'film.tagging'))) return 'could not open film.tagging';
    await p.fill('main input[list="film-cause-tags"]', 'ct_tag');
    await p.locator('main button', { hasText: 'Add tag' }).first().click(); await sleep(200);
    if (!/ct_tag/.test(await main())) return 'tag not shown on the play';
    await p.click('main [data-film-only-tag]'); await stable(p);
    if (!/^1 plays/m.test(await main())) return `tag filter shows ${(await main()).match(/\d+ plays/)?.[0]}`;
    await p.click('main [data-film-save-reel]'); await sleep(200);
    return /saved to cut-ups/.test(await main()) ? null : 'reel not saved';
  });
  await step('film.cutups.build', async () => {
    if (!(await goScreen(p, 'film', 'film.cutups'))) return 'could not open film.cutups';
    await p.click('main [data-build-reel="early_downs"]'); await sleep(200);
    const t = await main();
    if (!/Built First and second down: [1-9]/.test(t)) return 'reel not built';
    await p.locator('main button', { hasText: 'Send to meeting' }).first().click(); await sleep(200);
    return /room meeting/.test(await main()) ? null : 'reel not sent';
  });
  await step('film.grades.regrade', async () => {
    if (!(await goScreen(p, 'film', 'film.grades'))) return 'could not open film.grades';
    if (!/Graded by the position coach/.test(await main())) return `no staff sheet: ${(await main()).slice(0, 200)}`;
    await p.locator('main table button').first().click(); await sleep(200);
    if (!/Graded by you/.test(await main())) return 'regrade did not take the sheet over';
    const accept = p.locator('main li button', { hasText: 'Accept' });
    if (!(await accept.count())) return 'no correction to accept';
    await accept.first().click(); await sleep(200);
    return /\[accepted\]/.test(await main()) ? null : 'correction not accepted';
  });
  await step('film.statistics.strength', async () => {
    if (!(await goScreen(p, 'film', 'film.statistics'))) return 'could not open film.statistics';
    const open = p.locator('main [data-view="strength"] button');
    if (!(await open.count())) return `no strength table: ${(await main()).slice(0, 200)}`;
    await open.first().click(); await stable(p);
    return (await p.getAttribute('.gm-shell', 'data-screen')) === 'film.tagging' ? null : 'team games did not open in tagging';
  });
}

async function saveRoundTrip(p: Page, start: string, flows: FlowResult[]): Promise<void> {
  const before = await seasonPanel(p);
  const top = await p.innerText('.gm-top');
  await setSidePanel(p, false);
  await sleep(2000); // let the queued save write
  await p.goto(URL0);
  await p.waitForSelector('main button', { timeout: 60_000 });
  const btn = p.locator('section[aria-label="Careers"] button', { hasText: `ct-${start}` });
  if (!(await btn.count())) { flows.push({ start, flow: 'save.listed', verdict: 'fail', note: 'save not in the load list' }); return; }
  flows.push({ start, flow: 'save.listed', verdict: 'pass', note: (await p.innerText('section[aria-label="Careers"]')).split('\n').filter((l) => l.includes(`ct-${start}`)).join(' ') });
  await btn.first().click();
  await p.waitForSelector('.gm-shell', { timeout: 600_000 }).catch(() => undefined);
  await settle(p);
  if (!(await p.locator('.gm-shell').count())) { flows.push({ start, flow: 'save.load', verdict: 'fail', note: (await p.innerText('body')).slice(0, 300) }); return; }
  const kept = (await p.locator('.gm-side').count()) === 0 && (await p.locator('[data-side-toggle="show"]').count()) > 0;
  flows.push({ start, flow: 'side-panel.kept', verdict: kept ? 'pass' : 'fail', note: kept ? 'hidden before the reload, still hidden after (O1.5.1)' : 'hidden before the reload, shown after' });
  await setSidePanel(p, true);
  const after = await seasonPanel(p);
  const top2 = await p.innerText('.gm-top');
  const same = after.record === before.record && after.standings === before.standings && top === top2;
  flows.push({ start, flow: 'save.round-trip', verdict: same ? 'pass' : 'fail', note: same ? `same record ${after.record}, standings and top bar` : `before "${top.replace(/\n/g, ' ')}" ${before.record} / after "${top2.replace(/\n/g, ' ')}" ${after.record}` });
}

function writeReport(screens: ScreenResult[], flows: FlowResult[]): void {
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({ url: URL0, starts: STARTS, flows, screens }, null, 1));
  const md: string[] = ['# Click-through report', '', `URL ${URL0}; starts ${STARTS.join(', ')}.`, '', '## Flows', '', '| Start | Flow | Result | Note |', '|---|---|---|---|'];
  for (const f of flows) md.push(`| ${f.start} | ${f.flow} | ${f.verdict.toUpperCase()} | ${f.note.replace(/\|/g, '/').replace(/\n/g, ' ')} |`);
  md.push('', '## Screens', '', '| Start | Screen | Result | Note | Controls (pass/warn/fail/skip) |', '|---|---|---|---|---|');
  for (const s of screens) {
    const n = (v: Verdict) => s.controls.filter((c) => c.verdict === v).length;
    md.push(`| ${s.start} | ${s.id} (${s.title}) | ${s.verdict.toUpperCase()} | ${s.note.replace(/\|/g, '/')} | ${n('pass')}/${n('warn')}/${n('fail')}/${n('skip')} |`);
  }
  md.push('', '## Controls that failed or did nothing', '', '| Start | Screen | Control | Kind | Result | Note |', '|---|---|---|---|---|---|');
  for (const s of screens) for (const c of s.controls) if (c.verdict === 'fail' || c.verdict === 'warn') md.push(`| ${s.start} | ${s.id} | ${c.label.replace(/\|/g, '/')} | ${c.kind} | ${c.verdict.toUpperCase()} | ${c.note.replace(/\|/g, '/')} |`);
  writeFileSync(join(OUT, 'report.md'), md.join('\n') + '\n');
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await launch();
  const screens: ScreenResult[] = [];
  const flows: FlowResult[] = [];
  for (const start of STARTS) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    // tsx names arrow functions with a __name helper that page.evaluate bodies then call; give the page one.
    await ctx.addInitScript('globalThis.__name = (f) => f;');
    const p = await ctx.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console ${m.text()}`); });
    p.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    try {
      const t0 = Date.now();
      flows.push(...await newCareer(p, start, errors));
      if (!(await p.locator('.gm-shell').count())) throw new Error('no career root after the new-game flow');
      const list = await listScreens(p);
      flows.push({ start, flow: 'shell.screens', verdict: 'pass', note: `${list.length} screens in ${new Set(list.map((s) => s.hub)).size} hubs` });
      // Below 1440 px the side panel overlays the screen (O1.5.1) and covers buttons on the right. Check that the
      // panel's Hide and Show buttons work, then crawl with it hidden; it comes back before the season flow.
      flows.push(await sidePanelToggle(p, start));
      await setSidePanel(p, false);
      for (const s of list) {
        if (ONLY.length && !ONLY.includes(s.id)) continue;
        errors.splice(0);
        const ok = await goScreen(p, s.hub, s.id);
        if (!ok) { screens.push({ start, ...s, verdict: 'fail', note: 'could not open', textChars: 0, controls: [], errors: [] }); continue; }
        const c = await classify(p);
        await rawScan(p, start, s.id);
        const openErr = errors.splice(0);
        const controls = BUTTONS && c.verdict !== 'fail' ? await crawlControls(p, s.hub, s.id, errors) : [];
        const verdict: Verdict = openErr.length ? 'fail' : c.verdict;
        screens.push({ start, ...s, verdict, note: openErr.length ? `error on open: ${openErr.join(' | ').slice(0, 200)}` : c.note, textChars: c.chars, controls, errors: openErr });
        process.stdout.write(`${start} ${s.id} ${verdict} ${controls.length} controls\n`);
      }
      for (const o of slowOpens.splice(0)) flows.push({ start, flow: `open.${o.id}`, verdict: 'warn', note: `took ${Math.round(o.ms / 1000)} s to open` });
      errors.splice(0);
      await setSidePanel(p, true);
      if (SEASON) await playYear(p, start, errors, flows);
      // Screens that fill from played games (film from staff-run games, G-63): open again after the games.
      for (const id of AFTER) {
        const s = list.find((x) => x.id === id);
        if (!s || !(await goScreen(p, s.hub, s.id))) { flows.push({ start, flow: `after-games.${id}`, verdict: 'fail', note: 'could not open' }); continue; }
        const c = await classify(p);
        const waiting = c.note.startsWith('waiting');
        flows.push({ start, flow: `after-games.${id}`, verdict: c.verdict === 'fail' ? 'fail' : waiting ? 'warn' : 'pass', note: `${c.note} (${c.chars} chars)` });
      }
      await saveRoundTrip(p, start, flows);
      flows.push({ start, flow: 'run.time', verdict: 'pass', note: `${Math.round((Date.now() - t0) / 1000)} s` });
    } catch (e) {
      await p.screenshot({ path: `${OUT}/crash-${start}.png` }).catch(() => {});
      flows.push({ start, flow: 'run.crash', verdict: 'fail', note: `${(e as Error).message.split('\n').slice(0, 8).join(' / ')} | page errors: ${errors.join(' | ').slice(0, 300)}` });
    }
    writeReport(screens, flows);
    await ctx.close();
  }
  await browser.close();
  writeReport(screens, flows);
  writeFileSync(join(OUT, 'raw-keys.json'), JSON.stringify(rawHits, null, 1));
  console.log(`raw keys: ${rawHits.length} places${rawHits.length ? `\n${rawHits.map((h) => `  ${h.start} ${h.where}: ${h.hits.join(', ')}`).join('\n')}` : ''}`);
  const tally = (v: Verdict) => screens.filter((s) => s.verdict === v).length + flows.filter((f) => f.verdict === v).length;
  console.log(`click-through: ${tally('pass')} pass, ${tally('warn')} warn, ${tally('fail')} fail; report ${join(OUT, 'report.md')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
