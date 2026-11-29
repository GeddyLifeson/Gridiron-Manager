import { stateHash, chainNext, canonicalBytes, bytesHash, CHAIN_GENESIS } from '@gm/engine-core';
import { applyCommand } from '@gm/league';
import type { ReplayDeps, save } from '@gm/store';
import type { WorldState } from '@gm/schema';

/** Same deps as app-services' replayDeps, built from core packages only (headless may not import app packages other than store). */
export function replayDeps(): ReplayDeps {
  return { apply: (w, cmd) => applyCommand(w, cmd), stateHash, eventsHash: (e) => bytesHash(canonicalBytes(e)), chainNext, genesis: CHAIN_GENESIS };
}

/** Same core functions as app-services' saveDeps, for replaying save core files (format 2 and later). */
export function saveCoreDeps(): save.SaveCoreDeps<WorldState> {
  return {
    apply: (w, cmd) => {
      const r = applyCommand(w, cmd);
      return r.ok ? { ok: true, state: r.world, events: r.events } : { ok: false, reason: r.reason, code: r.code };
    },
    stateHash,
    bytesHash,
    eventsHash: (e) => bytesHash(canonicalBytes(e)),
    chainNext,
    genesis: CHAIN_GENESIS,
  };
}
