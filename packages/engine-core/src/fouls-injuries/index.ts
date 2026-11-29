// Fouls and injuries from play (bible J10, work package WP-22).
//
// Wiring for the tick resolver (WP-23): `foulsInjuriesPlug()` is a `StagePlug` with id 'foulsInjuries'.
// Its `create` takes the play's shared perception (for J3.5.1 "located the ball") and player AI (for
// K1.3.3 deliberate fouls) and returns one Interact stage plus `hitLoad`, `wantsAfterWhistle` and
// `explain`. `createFoulsInjuries(options)` is the same module without the port types, for tests and
// for callers that hold the shared instances themselves.
//
// Not re-exported from the engine-core barrel: the integrator owns barrels.
import type { PlayServices, StagePlug } from '../tick-resolver/ports.ts';
import { surfaceOf } from '../ball/loose.ts';
import { FOULS_INJURIES_VERSION, createFoulsInjuries, type FoulsInjuriesOptions } from './stage.ts';

export * from './params.ts';
export * from './formulas.ts';
export * from './stage.ts';

/** Game-layer inputs the shared services do not carry (team discipline, instructions, load, surface). */
export type FoulsInjuriesExtras = Omit<FoulsInjuriesOptions, 'landingEstimate' | 'foulIntent'>;

export function foulsInjuriesPlug(extras: FoulsInjuriesExtras = {}): StagePlug {
  return {
    id: 'foulsInjuries',
    version: FOULS_INJURIES_VERSION,
    create(services: PlayServices) {
      const m = createFoulsInjuries({
        // L3.4.1: the team layer the contract carries on each team, unless the caller overrides it.
        teamLayer: (side) => services.input().teams[side]!.teamDiscipline,
        // J10.6.1 surface term: 1 on an artificial field, 0 on grass or the neutral gate field (J12 surface type).
        // Club injury load (SimTeam.injuryLoad), 1 when the team carries none.
        clubLoad: (side) => services.input().teams[side]!.injuryLoad ?? 1,
        surface: (w) => (surfaceOf(w.environment).artificial ? 1 : 0),
        ...extras,
        landingEstimate: (w, s, out) => services.perception.landingEstimate(w, s, out),
        foulIntent: (s) => services.playerAi.foulIntent(s),
      });
      return { stages: m.stages, hitLoad: m.hitLoad, wantsAfterWhistle: m.wantsAfterWhistle, explain: m.explain };
    },
  };
}
