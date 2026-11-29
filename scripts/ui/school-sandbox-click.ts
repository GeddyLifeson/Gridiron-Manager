// Click-through rows for the coaching school drills, the surgery choice, the sandbox switch and the new-game designer
// step (PR 523; the full crawl is scripts/ui/click-through.ts in PR 513). Drives the real browser build: makes a
// small no-past world with the sandbox switch on, designs one player before the world starts, begins the career,
// then presses the kneel-down answers, a call-speed rep and the surgery buttons, and checks each did what it should.
//
// Run:  npx tsx scripts/ui/school-sandbox-click.ts [--url http://localhost:5173/] [--out test-results/school-click]
// Needs the dev server (npm run dev) or any served build at --url. Writes report.md and report.json to --out.
import { chromium, type Browser, type Page } from 'playwright';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Verdict = 'pass' | 'fail' | 'warn' | 'skip';
interface Row { row: string; verdict: Verdict; note: string }

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] ? args[i + 1]! : d; };
const URL0 = opt('url', 'http://localhost:5173/');
const OUT = opt('out', 'test-results/school-click');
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

async function goScreen(p: Page, id: string): Promise<boolean> {
  const hubs = await p.$$eval('[data-hub]', (els) => els.map((e) => e.getAttribute('data-hub')!));
  for (const hub of hubs) {
    await p.click(`[data-hub="${hub}"]`);
    await sleep(200);
    const b = p.locator(`.gm-screens [data-screen="${id}"]`);
    if (await b.count()) { await b.first().click(); await sleep(400); return (await p.getAttribute('.gm-shell', 'data-screen')) === id; }
  }
  return false;
}

async function run(): Promise<Row[]> {
  const rows: Row[] = [];
  const add = (row: string, ok: boolean | 'warn', note: string) => rows.push({ row, verdict: ok === 'warn' ? 'warn' : ok ? 'pass' : 'fail', note });
  const browser = await launch();
  const p = await browser.newPage();
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(e.message));
  try {
    // New game: a college origin start, no past, small world.
    await p.goto(URL0);
    await p.waitForSelector('main button', { timeout: 60_000 });
    const inputs = p.locator('main input:not([type=radio])');
    await inputs.nth(0).fill('Test');
    await inputs.nth(1).fill('School');
    await inputs.nth(2).fill('ct-school');
    await p.locator('main select').first().selectOption({ label: 'College' });
    await p.click("text=Next: the world's past");
    await p.check('text=No past: start in 2026');
    await p.selectOption('main select', { label: 'Small' });
    await p.click('text=Play the past');
    await settle(p);
    await p.click('text=Keep this world');
    await settle(p);

    // Sandbox switch (data-testid ng-sandbox).
    const box = p.getByTestId('ng-sandbox');
    await box.check();
    add('newgame.sandbox checkbox', await box.isChecked(), 'switch on');

    // Designer step before the world starts.
    await p.getByTestId('ng-design').click();
    await p.waitForSelector('[data-testid=ng-designer]', { timeout: 300_000 }).catch(() => undefined);
    const inDesigner = await p.getByTestId('ng-designer').count();
    add('newgame.design players first', inDesigner > 0, inDesigner ? 'designer opened on the made world' : (await p.innerText('main')).slice(0, 200));
    if (inDesigner) {
      const before = await p.getByTestId('ng-designed').innerText();
      const startBtn = p.locator('[data-testid=ng-designer] [data-start=archetype] button').first();
      if (await startBtn.count()) {
        await startBtn.click(); await sleep(300);
        const commit = p.locator('[data-testid=ng-designer] button', { hasText: 'Save player' }).first();
        const sandboxToggle = p.locator('[data-testid=ng-designer] label', { hasText: 'Sandbox: remove the limits' }).locator('input[type=checkbox]');
        if (await sandboxToggle.count()) { await sandboxToggle.check().catch(() => undefined); await sleep(200); }
        if (await commit.count()) { await commit.click(); await sleep(400); }
        const after = await p.getByTestId('ng-designed').innerText();
        add('newgame.designer commit', after !== before, `${before} -> ${after}`);
      } else add('newgame.designer commit', 'warn', 'no archetype start button found by label');
      await p.getByTestId('ng-begin').click();
    }
    await p.waitForSelector('.gm-shell', { timeout: 300_000 }).catch(() => undefined);
    await settle(p);
    add('newgame.begin career', (await p.locator('.gm-shell').count()) > 0, 'career root shown');

    // A sandbox world keeps the designer open after the start.
    if (await goScreen(p, 'people.player_designer')) {
      const t = await p.innerText('main');
      add('people.player_designer in a sandbox world', !/D13\.1\.1/.test(t), /D13\.1\.1/.test(t) ? 'closed by D13.1.1' : 'open');
    } else add('people.player_designer in a sandbox world', false, 'screen not reachable');

    // Coaching school drills.
    if (await goScreen(p, 'school.drills')) {
      const k = p.locator('[data-answer]').first();
      if (await k.count()) {
        const id0 = await p.locator('[data-problem]').getAttribute('data-problem');
        await k.click(); await sleep(400);
        const id1 = await p.locator('[data-problem]').getAttribute('data-problem');
        const review = await p.locator('.gm-school-kneel-review').count();
        add('school.kneel answer', id1 !== id0 && review > 0, `${id0} -> ${id1}, review ${review ? 'shown' : 'missing'}`);
      } else add('school.kneel answer', false, 'no kneel buttons');
      const e = p.locator('[data-call-entry]').first();
      if (await e.count()) {
        const c0 = await p.locator('[data-call]').getAttribute('data-call');
        await sleep(1500);
        await e.click(); await sleep(600);
        const c1 = await p.locator('[data-call]').getAttribute('data-call').catch(() => null);
        const rev = await p.locator('.gm-school-call-review').innerText().catch(() => '');
        add('school.call-speed rep', c1 !== c0 && /Result/.test(rev), `${c0} -> ${c1}: ${rev.split('\n')[0] ?? ''}`);
      } else add('school.call-speed rep', (await p.locator('[data-call-empty]').count()) > 0 ? 'warn' : false, 'call sheet has no offense calls yet');
    } else add('school.drills', false, 'screen not reachable');

    // Surgery buttons on the health screen (only when the team has a case the surgery choice applies to).
    if (await goScreen(p, 'team.health')) {
      const s = p.locator('[data-surgery-ask]').first();
      if (await s.count()) {
        const before = await p.innerText('main');
        await s.click(); await sleep(400);
        add('team.health surgery button', (await p.innerText('main')) !== before, 'view changed');
      } else add('team.health surgery button', 'warn', 'no open case with a surgery choice at the start of the career');
    } else add('team.health', false, 'screen not reachable');
  } catch (e) {
    add('run', false, (e as Error).message.split('\n')[0]!);
  } finally {
    add('page errors', errors.length === 0, errors.slice(0, 3).join(' | ') || 'none');
    await browser.close();
  }
  return rows;
}

const rows = await run();
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'report.json'), JSON.stringify(rows, null, 2));
writeFileSync(join(OUT, 'report.md'), ['| Row | Verdict | Note |', '|---|---|---|', ...rows.map((r) => `| ${r.row} | ${r.verdict} | ${r.note.replace(/\|/g, '/')} |`)].join('\n') + '\n');
for (const r of rows) console.log(`${r.verdict.padEnd(4)} ${r.row}: ${r.note}`);
process.exitCode = rows.some((r) => r.verdict === 'fail') ? 1 : 0;
