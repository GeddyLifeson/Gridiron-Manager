// The seat's coordinators call from the head coach's call sheet (G-68, I2.2.2; Marlon 2026-11-26: plays he draws go
// on the call sheet and are called in games, and staff-run games are called by his coordinators). The sheet is the
// one the console opens with, so the boxes, entries and drawn plays the user put on it are what the staff calls.
//
// For a scrimmage snap the coordinator goes to the box the console's automatic focus would open (`focusBox`: the
// rules in the user's order, then the base box for the down) and calls one of its entries. Everything the sheet
// does not cover stays with the stand-in decider (the level's chart caller): kicks, returns, kneels and spikes, the
// try, every prompt, and a snap whose box is missing or empty.
//
// ASSUMPTION (no source read yet on how a coordinator picks inside a box): an even draw over the box's installed
// entries from the staff's own stream, never the call he made on the snap before when the box has another.
import { yardsToGoal, type Decider, type Decision, type DecisionView, type FieldGeometry } from '@gm/schema';
import type { LineupFor } from './decision.ts';
import { focusBox, type CallSheet, type SheetEntry, type SheetSituation } from './sheet.ts';

export interface SheetCallerOptions {
  /** The head coach's offense and defense sheets as they stand now (a call drawn during the game included). */
  readonly sheets: () => { readonly offense?: CallSheet; readonly defense?: CallSheet };
  readonly lineup: LineupFor;
  readonly geometry: FieldGeometry;
  /** A uniform draw in [0, 1) for a scope (the staff's `coachAI` stream, J13.2.1). */
  readonly draw: (scope: readonly (string | number)[]) => number;
}

/** The situation as the sheet's rules read it, from the caller's side (session.ts builds the console's the same way). */
function sheetSituation(view: DecisionView, geometry: FieldGeometry, side: 0 | 1): SheetSituation {
  const s = view.situation;
  return {
    down: s.down, distance: s.distanceYd === null ? null : Math.round(s.distanceYd), toGoal: Math.round(yardsToGoal(geometry, s.ballX, s.attackDir)),
    twoMinute: s.insideTwoMinute, lastPlayOfHalf: false, scoreDiff: s.score[side] - s.score[side === 0 ? 1 : 0], personnel: null, suddenChange: false, noHuddle: false,
  };
}

/** A decider that calls the scrimmage snaps from the sheet and leaves the rest to `stand`. */
export function sheetCaller(stand: Decider, o: SheetCallerOptions): Decider & { readonly fromSheet: () => number } {
  const side = stand.side;
  const last: { offense: string | null; defense: string | null } = { offense: null, defense: null };
  let fromSheet = 0;
  const pick = (unit: 'offense' | 'defense', view: DecisionView): SheetEntry | null => {
    const sheet = o.sheets()[unit];
    if (!sheet) return null;
    const focus = focusBox(sheet, sheetSituation(view, o.geometry, side));
    const box = sheet.boxes.find((b) => b.id === focus.boxId);
    const all = (box?.entries ?? []).filter((e) => e.call.unit === unit && e.readiness !== 'not_installed');
    if (all.length === 0) return null;
    const fresh = all.length > 1 ? all.filter((e) => e.id !== last[unit]) : all;
    const s = view.situation;
    const e = fresh[Math.min(fresh.length - 1, Math.floor(o.draw([unit, s.gameId, s.playNumber, view.request.requestId]) * fresh.length))]!;
    last[unit] = e.id;
    return e;
  };
  return {
    side,
    fromSheet: () => fromSheet,
    decide(view: DecisionView): Decision | null {
      const d = stand.decide(view);
      if (!d || view.situation.playKind !== 'scrimmage') return d;
      const sc = d.snappingCall, oc = d.opposingCall;
      if (view.request.type === 'snapping_call' && sc?.unit === 'offense' && sc.kind !== 'kneel' && sc.kind !== 'spike') {
        const e = pick('offense', view);
        if (!e || e.call.unit !== 'offense') return d;
        fromSheet++;
        return { ...d, snappingCall: { ...e.call, tempo: sc.tempo, players: o.lineup('offense', e.call.personnelCode) } };
      }
      if (view.request.type === 'opposing_call' && oc?.unit === 'defense') {
        const e = pick('defense', view);
        if (!e || e.call.unit !== 'defense') return d;
        fromSheet++;
        return { ...d, opposingCall: { ...e.call, players: o.lineup('defense', null) } };
      }
      return d;
    },
  };
}
