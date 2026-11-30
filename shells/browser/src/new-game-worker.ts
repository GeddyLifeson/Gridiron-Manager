// The new-game history runs here, off the main thread (P2.1.2): the world's past takes minutes to hours,
// and the screen stays live with progress. The wall clock is allowed in the shell (J13.4.1).
// The week's games and the season point's development years go to a pool of helper workers, one per spare
// core up to 8, through shared memory (newgame/parallel.ts). The page must be cross-origin isolated for
// that (the desktop shell's and the dev server's COOP/COEP headers); without it the past plays here alone.
import { newgame } from '@gm/app-services';

type Scope = Parameters<typeof newgame.serveWorker>[0];
const scope = self as unknown as Scope;
// Requests that arrive while the helpers start are kept and answered once the service is up.
const early: { data: unknown }[] = [];
scope.onmessage = (e) => { early.push(e); };

const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
// This worker takes jobs too, and the screen keeps a core: helpers = cores - 2. Each helper holds its own copy
// of the game engine, so the pool stops at 4 (measured 2026-11-30: 8 helpers pushed a 32 GB PC with other
// programs open past 85% memory, 3 peaked near 4.5 GB in all) and at 2 where the browser reports under 8 GB.
const memoryGb = typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number }).deviceMemory : undefined;
const helpers = Math.max(0, Math.min(memoryGb !== undefined && memoryGb < 8 ? 2 : 4, cores - 2));
const pool = helpers > 0
  ? await newgame.startPastPool(() => new Worker(new URL('./past-helper.ts', import.meta.url), { type: 'module' }) as unknown as newgame.HelperWorker, helpers)
  : null;

newgame.serveWorker(scope, { now: () => performance.now(), ...(pool ? { binding: { gamesBatch: pool.gamesBatch, developBatch: pool.developBatch } } : {}) });
for (const e of early) scope.onmessage?.(e);
