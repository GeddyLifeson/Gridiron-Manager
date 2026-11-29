// Health screen data as the screen draws it (H5). Same shapes as app-services play/team-health.ts; app-ui keeps
// structural copies so the screen imports no core package.
import TEXT from './text.json';

export type UiPressureKind = 'ask_trainer' | 'ask_player' | 'override_snap_cap';

export interface UiHealthRow {
  readonly caseId: number;
  readonly personId: number;
  readonly name: string;
  readonly position: string;
  readonly typeId: string;
  readonly state: string;
  readonly limits: { readonly snapCap: number | null; readonly noContactPractice: boolean; readonly maxPractice: string } | null;
  readonly rangeDays: readonly [number, number] | null;
  readonly protocolStep: number | null;
  readonly practice: string;
  readonly pressed: number;
  readonly kinds: readonly UiPressureKind[];
}

export interface UiHealth {
  readonly viewer: string;
  readonly scope: 'team' | 'unit' | 'group';
  readonly ranges: boolean;
  readonly rows: readonly UiHealthRow[];
  readonly last: { readonly caseId: number; readonly personId: number; readonly kind: UiPressureKind; readonly effective: boolean; readonly answer: string | null } | null;
}

export type HealthUiIntent = { kind: 'press'; caseId: number; pressure: UiPressureKind } | { kind: 'open_player'; personId: number };

const STRINGS: Record<string, string> = (TEXT as { strings: Record<string, string> }).strings;

/** Health text by id with `{slot}` filled; an unknown id shows itself so a gap is visible (O6.6.1). */
export function ht(id: string, slots: Record<string, string | number> = {}): string {
  const s = STRINGS[id];
  if (s === undefined) return id;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in slots ? String(slots[k]) : m));
}
export const healthTextIds = (): string[] => Object.keys(STRINGS);

/** Injury type ids read with spaces ("hamstring_strain" as "hamstring strain"). */
export const injuryLabel = (typeId: string): string => typeId.replace(/[_.]/g, ' ');
