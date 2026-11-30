// The played past on every core (P2.1.2, P6.3; G-97). The world loop is synchronous: a weekly pass asks
// for the week's games and needs them back before its next step, and the season point develops every
// player before the roster cycle. So the new-game worker hands each such batch to a pool of helper
// workers and BLOCKS (Atomics.wait, allowed in a worker) until every job is back, taking jobs itself
// meanwhile, as the headless sync pool does in Node (headless week-pool/pool.ts).
//
// A blocked worker cannot receive messages, so answers come back through shared memory: each helper has
// its own mailbox (a SharedArrayBuffer), writes one answer there as JSON text, raises its flag and bumps
// the shared wake word, then waits for the flag to drop before its next answer. The blocked caller drains
// full mailboxes whenever it wakes. An answer too big for the mailbox is marked so, and the caller plays
// that job itself.
//
// Determinism (J13.3.2, Q1.3.1): a job's answer depends on nothing but the job. Results are placed by job
// index, so which thread ran what, and when, is recorded nowhere; the parallel-equals-serial test holds a
// pooled history equal to an inline one, world hash for world hash.
//
// Needs SharedArrayBuffer, so a cross-origin isolated page (COOP same-origin, COEP require-corp: the
// desktop shell's headers and the dev server's). Without it there is no pool and the past plays in place.
import { DMATH, field, stream } from '@gm/engine-core';
import { stats } from '@gm/engine-game';
import { development } from '@gm/league';
import type { PlayingBlock } from '@gm/schema';
import { season, turnover, type loop } from '@gm/world';

// ---------- the jobs ----------

/** One history game: a pure function of its rule set, game id and seed (placeholder rosters, history-game.ts). */
export interface PastGameJob { readonly ruleSetId: string; readonly gameId: number; readonly seedHex: string }
export type DevelopmentJob = Parameters<NonNullable<turnover.TurnoverBinding['developBatch']>>[0][number];
/** A chunk of players' development years (fewer, larger messages). */
export type DevelopmentChunk = readonly DevelopmentJob[];

export type PastJob = { readonly kind: 'game'; readonly job: PastGameJob } | { readonly kind: 'dev'; readonly chunk: DevelopmentChunk };
export type PastResult = loop.GamePlayed | PlayingBlock[];

/** The resolver history games play on (session.ts HISTORY_RESOLVER; ruling 2026-11-29). */
const RESOLVER = 'reference' as const;
const STREAM_DEVELOPMENT = turnover.STREAM_DEVELOPMENT;

/** The job function, the same in the caller and in every helper: one engine per rule set, built on first use. */
export function createPastRunner(): (job: PastJob) => PastResult {
  const cores = new Map<string, { core: season.RealGameCore; stats: ReturnType<typeof stats.createStatsModule> }>();
  let n: development.DevNumbers | null = null;
  return (j) => {
    if (j.kind === 'game') {
      let e = cores.get(j.job.ruleSetId);
      if (!e) {
        const core = season.createRealGameCore(j.job.ruleSetId, { resolver: RESOLVER });
        e = { core, stats: stats.createStatsModule({ geometry: field.fieldGeometry(core.rules), params: core.params }) };
        cores.set(j.job.ruleSetId, e);
      }
      return season.playHistoryGame(e.core, e.stats, j.job.gameId, j.job.seedHex);
    }
    n ??= development.devNumbers();
    const dn = n;
    // turnover/development.ts developmentJobResult, job for job.
    return j.chunk.map((job) => development.developYear(
      dn, DMATH, { position: job.position, ageYears: job.ageYears, playing: job.playing, facets: job.facets },
      development.teachingYearPlan(dn, job.role, job.position, job.teaching ?? 1, job.inSeasonReps),
      (k) => stream(job.seed, STREAM_DEVELOPMENT, [job.personId, job.season, k]),
    ));
  };
}

// ---------- the shared-memory protocol ----------

/** Control words: the next job index to claim, and the wake word the caller waits on. */
const CTL_NEXT = 0, CTL_WAKE = 1, CTL_WORDS = 2;
/** Mailbox header (Int32 words): full flag, job index, state (1 answer, 0 error text, 2 too big), byte length. */
const MB_FLAG = 0, MB_INDEX = 1, MB_STATE = 2, MB_LEN = 3, MB_HEADER_BYTES = 16;
const STATE_ERROR = 0, STATE_OK = 1, STATE_TOO_BIG = 2;
/** Default mailbox: 8 MB of answer text (a development chunk of 128 players is well under 1 MB). */
export const MAILBOX_BYTES = 8 * 1024 * 1024;

type ToHelper =
  | { readonly kind: 'init'; readonly ctl: SharedArrayBuffer; readonly mailbox: SharedArrayBuffer }
  | { readonly kind: 'batch'; readonly jobs: readonly PastJob[] };
type FromHelper = { readonly kind: 'ready' } | { readonly kind: 'fatal'; readonly error: string };

/** A helper as the pool sees it (the DOM Worker, or anything with the same members). */
export interface HelperWorker {
  postMessage(m: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror?: ((e: unknown) => void) | null;
  terminate(): void;
}

/** The helper's side: the helper script calls this with its global scope. */
export function serveHelper(scope: { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null }): void {
  const run = createPastRunner();
  const enc = new TextEncoder();
  let ctl: Int32Array | null = null, head: Int32Array | null = null, bytes: Uint8Array | null = null;
  scope.onmessage = (e) => {
    const m = e.data as ToHelper;
    if (m.kind === 'init') {
      ctl = new Int32Array(m.ctl);
      head = new Int32Array(m.mailbox, 0, MB_HEADER_BYTES / 4);
      bytes = new Uint8Array(m.mailbox, MB_HEADER_BYTES);
      scope.postMessage({ kind: 'ready' } satisfies FromHelper);
      return;
    }
    if (!ctl || !head || !bytes) { scope.postMessage({ kind: 'fatal', error: 'batch before init' } satisfies FromHelper); return; }
    const c = ctl, h = head, b = bytes;
    for (;;) {
      const index = Atomics.add(c, CTL_NEXT, 1);
      if (index >= m.jobs.length) break;
      let state = STATE_OK, text: string;
      try { text = JSON.stringify(run(m.jobs[index]!)); } catch (err) { state = STATE_ERROR; text = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err); }
      let data = enc.encode(text);
      if (data.length > b.length) { state = STATE_TOO_BIG; data = new Uint8Array(0); }
      // The last answer must be taken before this one is written.
      while (Atomics.load(h, MB_FLAG) === 1) Atomics.wait(h, MB_FLAG, 1);
      b.set(data);
      Atomics.store(h, MB_INDEX, index); Atomics.store(h, MB_STATE, state); Atomics.store(h, MB_LEN, data.length);
      Atomics.store(h, MB_FLAG, 1);
      Atomics.add(c, CTL_WAKE, 1); Atomics.notify(c, CTL_WAKE);
    }
  };
}

export interface PastPool {
  readonly helpers: number;
  /** Runs every job (helpers and caller together) and returns the answers in job order. Blocks. */
  run(jobs: readonly PastJob[]): PastResult[];
  /** The world's batch ports over this pool. */
  readonly gamesBatch: loop.GameBatchPort;
  readonly developBatch: NonNullable<turnover.TurnoverBinding['developBatch']>;
  dispose(): void;
}

/** Whether this host can block on shared memory (a cross-origin isolated page, or Node). */
export function canPool(): boolean {
  const g = globalThis as { crossOriginIsolated?: boolean; SharedArrayBuffer?: unknown; Atomics?: unknown };
  return typeof g.SharedArrayBuffer === 'function' && typeof g.Atomics === 'object' && g.crossOriginIsolated !== false;
}

/**
 * Starts `size` helpers and resolves once each is ready (a nested worker does not start until its parent
 * yields, so the pool is made before the history blocks). Resolves null when the host cannot pool or a
 * helper fails to start: the past then plays in place.
 */
export async function startPastPool(spawn: () => HelperWorker, size: number, o: { readonly mailboxBytes?: number; readonly devChunk?: number; readonly startMs?: number } = {}): Promise<PastPool | null> {
  if (!canPool() || !(size >= 1)) return null;
  const mailboxBytes = o.mailboxBytes ?? MAILBOX_BYTES;
  const ctl = new Int32Array(new SharedArrayBuffer(CTL_WORDS * 4));
  const boxes: { head: Int32Array; bytes: Uint8Array }[] = [];
  const workers: HelperWorker[] = [];
  const started: Promise<boolean>[] = [];
  for (let w = 0; w < size; w++) {
    const sab = new SharedArrayBuffer(MB_HEADER_BYTES + mailboxBytes);
    boxes.push({ head: new Int32Array(sab, 0, MB_HEADER_BYTES / 4), bytes: new Uint8Array(sab, MB_HEADER_BYTES) });
    let worker: HelperWorker;
    try { worker = spawn(); } catch { for (const x of workers) x.terminate(); return null; }
    workers.push(worker);
    started.push(new Promise<boolean>((resolve) => {
      worker.onmessage = (e) => { const m = e.data as FromHelper; resolve(m.kind === 'ready'); };
      if (worker.onerror !== undefined) worker.onerror = () => resolve(false);
    }));
    worker.postMessage({ kind: 'init', ctl: ctl.buffer as SharedArrayBuffer, mailbox: sab } satisfies ToHelper);
  }
  const timeout = new Promise<boolean[]>((resolve) => setTimeout(() => resolve([false]), o.startMs ?? 20_000));
  const ok = await Promise.race([Promise.all(started), timeout]);
  if (!ok.every(Boolean)) { for (const x of workers) x.terminate(); return null; }
  for (const x of workers) { x.onmessage = null; if (x.onerror !== undefined) x.onerror = null; }

  const local = createPastRunner();
  const dec = new TextDecoder();
  let closed = false;
  const run = (jobs: readonly PastJob[]): PastResult[] => {
    if (closed) throw new Error('past pool: closed');
    const total = jobs.length;
    if (total === 0) return [];
    const out: (PastResult | undefined)[] = new Array(total);
    const errors = new Map<number, string>();
    let got = 0;
    Atomics.store(ctl, CTL_NEXT, 0);
    for (const x of workers) x.postMessage({ kind: 'batch', jobs } satisfies ToHelper);
    const take = (i: number, f: () => PastResult) => {
      try { out[i] = f(); } catch (err) { errors.set(i, err instanceof Error ? err.message : String(err)); }
      got++;
    };
    const drain = () => {
      for (const box of boxes) {
        if (Atomics.load(box.head, MB_FLAG) !== 1) continue;
        const index = box.head[MB_INDEX]!, state = box.head[MB_STATE]!, len = box.head[MB_LEN]!;
        // TextDecoder refuses a view on shared memory: copy out first.
        const text = state === STATE_TOO_BIG ? '' : dec.decode(box.bytes.slice(0, len));
        Atomics.store(box.head, MB_FLAG, 0); Atomics.notify(box.head, MB_FLAG);
        if (state === STATE_OK) take(index, () => JSON.parse(text) as PastResult);
        else if (state === STATE_TOO_BIG) take(index, () => local(jobs[index]!));
        else { errors.set(index, text); got++; }
      }
    };
    // The caller takes jobs too, draining between them so no helper waits long on its mailbox.
    for (;;) {
      const i = Atomics.add(ctl, CTL_NEXT, 1);
      if (i >= total) break;
      take(i, () => local(jobs[i]!));
      drain();
    }
    while (got < total) {
      const seen = Atomics.load(ctl, CTL_WAKE);
      drain();
      if (got >= total) break;
      if (Atomics.wait(ctl, CTL_WAKE, seen, 600_000) === 'timed-out' && Atomics.load(ctl, CTL_WAKE) === seen) {
        throw new Error(`past pool: no answer for 10 minutes (${got} of ${total} back); a helper was lost`);
      }
    }
    if (errors.size > 0) {
      const first = Math.min(...errors.keys());
      throw new Error(`past pool: job ${first} failed: ${errors.get(first)}`);
    }
    return out as PastResult[];
  };
  const devChunk = o.devChunk ?? 128;
  return {
    helpers: size,
    run,
    gamesBatch: (reqs) => run(reqs.map((r) => ({ kind: 'game', job: { ruleSetId: r.ruleSetId, gameId: r.game.gameId, seedHex: r.seedHex } }))) as loop.GamePlayed[],
    developBatch: (jobs) => {
      const chunks: PastJob[] = [];
      for (let i = 0; i < jobs.length; i += devChunk) chunks.push({ kind: 'dev', chunk: jobs.slice(i, i + devChunk) });
      return (run(chunks) as PlayingBlock[][]).flat();
    },
    dispose() { closed = true; for (const x of workers.splice(0)) x.terminate(); },
  };
}
