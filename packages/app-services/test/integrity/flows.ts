// Flow records for the career integrity tests (thread "Check that screens and gameplay flow together",
// 2026-11-29). Each probe drives a real career through the actions the screens send and checks that the output
// changes the downstream state it should. A probe's expected status lives in the test's EXPECTED table: a known
// break is asserted as a break, so `npm run check` stays green on main and the probe fails loudly the day a fix
// makes the flow work ("now passes: set it to pass"). Every run writes its flow map to test-results/integrity/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';

export type FlowStatus = 'pass' | 'break';
export interface FlowRow {
  readonly id: string;
  /** Where the flow starts (a screen action or a game output) and the state it should change. */
  readonly from: string;
  readonly to: string;
  readonly status: FlowStatus;
  /** What the probe measured. */
  readonly detail: string;
}
export interface Expected { readonly status: FlowStatus; /** The fix thread or audit item that owns a break. */ readonly owner?: string }

const ROOT = resolvePath(import.meta.dirname, '../../../..');

export class FlowMap {
  readonly rows: FlowRow[] = [];
  constructor(private readonly name: string, private readonly expected: Readonly<Record<string, Expected>>) {}

  /** Records a probe; returns the message to assert on (null when the status is the expected one). */
  record(id: string, from: string, to: string, ok: boolean, detail: string): string | null {
    const status: FlowStatus = ok ? 'pass' : 'break';
    this.rows.push({ id, from, to, status, detail });
    const want = this.expected[id];
    if (!want) return `flow ${id} has no EXPECTED row (measured ${status}: ${detail})`;
    if (want.status === status) return null;
    return status === 'pass'
      ? `flow ${id} now passes (${detail}): set its EXPECTED row to pass and update the flow map`
      : `flow ${id} broke (${detail})`;
  }

  /** Writes test-results/integrity/<name>.json and .md (test-results is not tracked in git). */
  write(): void {
    const dir = join(ROOT, 'test-results', 'integrity');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${this.name}.json`), JSON.stringify(this.rows.map((r) => ({ ...r, owner: this.expected[r.id]?.owner ?? null })), null, 2));
    const lines = [`# ${this.name}`, '', '| Flow | From | To | Status | Measured | Owner |', '|---|---|---|---|---|---|'];
    for (const r of this.rows) lines.push(`| ${r.id} | ${r.from} | ${r.to} | ${r.status.toUpperCase()} | ${r.detail.replace(/\|/g, '/')} | ${this.expected[r.id]?.owner ?? ''} |`);
    writeFileSync(join(dir, `${this.name}.md`), `${lines.join('\n')}\n`);
  }
}
