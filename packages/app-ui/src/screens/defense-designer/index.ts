// Defensive call designer screen package entry (G-91). The integrator adds `defenseDesignerRoute(...)` to
// the shell's route table under the screen id below and re-exports this folder from @gm/app-ui (CR-G91-1).
import { createElement } from 'react';
import type { RouteEntry, ScreenProps } from '../../shell/index.ts';
import { DefenseDesignerScreen, type DefenseDraw } from './DefenseDesignerScreen.tsx';
import { RUN_FAMILY_IDS, type DefenseDesignerView, type RunFamilyId } from './types.ts';

export * from './types.ts';
export { DefenseDesignerScreen, DEFENSE_PENS, type DefensePen, type DefenseDraw, dt, designerTextIds, dutyText, canvasMap, CANVAS_DEFENSE_DEPTH_YD, CANVAS_OFFENSE_DEPTH_YD, type DefenseDesignerScreenProps, type CanvasMap } from './DefenseDesignerScreen.tsx';

/** Registry screen this package fills (screens.json `football.defense_designer`, bible O3.2.1). */
export const DEFENSE_DESIGNER_SCREEN_ID = 'football.defense_designer';

/** What the route asks the read model for: kept in the view options (O1.1.3) so a link restores it. */
export interface DefenseDesignerQuery { readonly lookId: string | null; readonly slot: string | null; readonly family: RunFamilyId }

export function parseFamily(v: string | undefined): RunFamilyId {
  return (RUN_FAMILY_IDS as readonly string[]).includes(v ?? '') ? (v as RunFamilyId) : 'insideZone';
}

export function parseQuery(view: Record<string, string>): DefenseDesignerQuery {
  return { lookId: view.look ?? null, slot: view.slot ?? null, family: parseFamily(view.family) };
}

/**
 * Route entry. `load` returns the read-model view (`defenseDesignerView` in app-services) for the query;
 * `handTo` opens the delegation control of the hours strip (O3.7.2). Look, selected defender and run family
 * live in the view options. A read-only shell (O1.1.4) draws the screen without handlers.
 */
/** Hand drawing on the board (O3.2.1): the host redraws a defender, undoes or resets the call shown. */
export interface DefenseDesignerActions {
  draw(p: ScreenProps, slot: string, draw: DefenseDraw): void;
  undo(p: ScreenProps): void;
  reset(p: ScreenProps): void;
  /** Put the call as drawn in the playbook (absent: the board cannot publish). */
  publish?(p: ScreenProps): void;
}

export function defenseDesignerRoute(load: (p: ScreenProps, q: DefenseDesignerQuery) => DefenseDesignerView, handTo?: (p: ScreenProps) => void, act?: DefenseDesignerActions): RouteEntry {
  return {
    render: (p) => {
      const q = parseQuery(p.location.view);
      const set = (patch: Record<string, string>) => p.setView({ ...p.location.view, ...patch });
      return createElement(DefenseDesignerScreen, {
        view: load(p, q),
        onLook: (look: string) => set({ look }),
        onSelect: (slot: string) => set({ slot }),
        onFamily: (family: RunFamilyId) => set({ family }),
        onHandTo: handTo && !p.readOnly ? () => handTo(p) : undefined,
        onCall: (call: string) => set({ call }),
        ...(act && !p.readOnly ? {
          onDraw: (slot: string, d: DefenseDraw) => act.draw(p, slot, d),
          onUndo: () => act.undo(p),
          onReset: () => act.reset(p),
          ...(act.publish ? { onPublish: () => act.publish!(p) } : {}),
        } : {}),
      });
    },
  };
}
