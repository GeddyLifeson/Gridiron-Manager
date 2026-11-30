// One helper of the played past's pool (P2.1.2, P6.3): the new-game worker hands it history games and
// development years through shared memory while the history runs (app-services newgame/parallel.ts).
import { newgame } from '@gm/app-services';

newgame.serveHelper(self as unknown as Parameters<typeof newgame.serveHelper>[0]);
