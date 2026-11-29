// The sandbox world switch (D13.1.1). A world started as a sandbox keeps the player designer open after it starts;
// a sandbox career is never certified (N4). The flag rides in the world's system state, so it is in the save.
import type { loop } from '@gm/world';

/** `LiveWorld.systemState` key set to 1 in a sandbox world. */
export const SANDBOX_WORLD_KEY = 'career.sandbox_world';

/** True when the world was started as a sandbox world. */
export const isSandboxWorld = (w: loop.LiveWorld): boolean => w.systemState?.get(SANDBOX_WORLD_KEY) === 1;
