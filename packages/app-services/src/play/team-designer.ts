// The player designer in a career (G-92, D13.1.1; screens.json `people.player_designer`). The host over the seat's
// world: access is the people core's rule (a career world opens the designer only before it starts or when it is a
// sandbox world, never certified), so a running career shows the designer closed with that rule unless it was
// started as a sandbox world (the new-game switch sets `career.sandbox_world`). A committed player
// (possible only where access opens) is filed into the world's people with the next person id and the world is
// marked edited (D13.1.1 output). The new-game flow opens the same host on the new world before it starts
// (`beforeStart`), where the designer is open in any world.
import { DMATH, deriveSeed, seedToHex, stream } from '@gm/engine-core';
import type { designer, generator } from '@gm/people';
import type { PersonRecord } from '@gm/schema';
import type { loop } from '@gm/world';
import { playerDesignerHost, type PlayerDesignerHost } from '../read-models/player-designer/index.ts';
import { isSandboxWorld } from '../newgame/sandbox.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key set once a designed player enters the world (the record's "edited" mark). */
export const WORLD_EDITED_KEY = 'career.world_edited';

export interface SeatDesignerOptions {
  readonly certified?: boolean;
  /** Override of the world's own sandbox flag (`career.sandbox_world`, set at new game); tests only. */
  readonly sandboxWorld?: boolean;
  /** Grade scale (settings `grades.scale`). */
  readonly scaleId?: string;
  /**
   * The world has not started yet: the new-game flow's designer step, after the world is made and before the first
   * season (D13.1.1: "before a world starts"). The designer is open; a filed player still marks the world edited.
   */
  readonly beforeStart?: boolean;
}

export function seatDesignerHost(w: LiveWorld, userPersonId: number | null, o: SeatDesignerOptions = {}): PlayerDesignerHost {
  const rnd: generator.GeneratorRandom = {
    open: (n, s) => stream(w.seed, `designer.${n}`, s), seedHex: (n, s) => seedToHex(deriveSeed(w.seed, `designer.${n}`, s)), math: DMATH,
  };
  const world = (): designer.DesignerWorld => ({ kind: 'career', started: !(o.beforeStart ?? false), sandboxWorld: o.sandboxWorld ?? isSandboxWorld(w), certified: o.certified ?? false });
  return playerDesignerHost({
    world,
    seasonYear: () => w.date.seasonYear,
    nextPersonId: () => w.nextIds?.person ?? 1,
    env: () => ({ rnd, editorId: userPersonId, at: w.date, defaultRegion: 'Generated Region', scaleId: o.scaleId ?? 'decimal_5_9' }),
    recordOf: (id) => (w.people.get(id) as PersonRecord | undefined) ?? null,
    file: (p) => {
      w.people.set(p.record.id, p.record as never);
      if (w.nextIds) w.nextIds.person = Math.max(w.nextIds.person ?? 1, p.record.id + 1);
      if (p.marksWorldEdited) w.systemState.set(WORLD_EDITED_KEY, 1);
    },
  });
}
