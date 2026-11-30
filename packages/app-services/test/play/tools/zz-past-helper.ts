// A Node worker thread serving the played past's pool (newgame/parallel.ts), for the timing tool and tests.
import { parentPort } from 'node:worker_threads';
import { serveHelper } from '../../../src/newgame/parallel.ts';

const scope: Parameters<typeof serveHelper>[0] = { postMessage: (m) => parentPort!.postMessage(m), onmessage: null };
serveHelper(scope);
parentPort!.on('message', (m: unknown) => scope.onmessage?.({ data: m }));
