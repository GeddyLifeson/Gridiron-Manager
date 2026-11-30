// The parts of the cutdown read model (app-services play.cutdownView) this screen shows, and the intents it
// sends back. Declared here because app-ui imports only the app-services entry point.
import TEXT from './text.json';

const STRINGS: Record<string, string> = (TEXT as { strings: Record<string, string> }).strings;
export const cdTextIds = (): string[] => Object.keys(STRINGS);
/** The string for an id with `{slot}` filled; an unknown id shows itself so a gap is visible. */
export function ct(id: string, slots: Record<string, string | number> = {}): string {
  const s = STRINGS[id];
  if (s === undefined) return id;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in slots ? String(slots[k]) : m));
}

export type UiStrength = 'mention' | 'recommend' | 'insist';
export const STRENGTHS: readonly UiStrength[] = ['mention', 'recommend', 'insist'];
export type UiCutGrade = { state: 'graded'; mean: number; low: number; high: number; looks: number } | { state: 'unwatched' };
export interface UiCutLine {
  personId: number; name: string; position: string; age: number | null; grade: UiCutGrade;
  request: { ask: 'keep' | 'release'; strength: UiStrength } | null;
  last: { ask: 'keep' | 'release'; granted: boolean; reason: string } | null;
}
export interface CutdownUi {
  teamId: number; seasonYear: number; authority: 'decide' | 'delegated' | 'advise';
  holder: { personId: number; name: string; title: string | null } | null;
  respect: number; limit: number | null; count: number; toCut: number;
  lines: readonly UiCutLine[]; insists: number; mayDelegate: boolean; delegated: boolean; lastSeason: number | null;
}

/** What the screen asks the host to do: the app-services cutdown commands. */
export type CutdownIntent =
  | { kind: 'request'; personId: number; ask: 'keep' | 'release'; strength: UiStrength }
  | { kind: 'withdraw'; personId: number }
  | { kind: 'clear' }
  | { kind: 'delegate'; on: boolean };

/** The authority sentence at the top of the screen. */
export function authorityText(v: CutdownUi): string {
  if (v.authority !== 'advise') return ct(`cd.authority.${v.authority}`);
  if (!v.holder) return ct('cd.authority.adviseNobody');
  const holder = v.holder.title ? ct('cd.holder', { name: v.holder.name, title: v.holder.title }) : v.holder.name;
  return ct('cd.authority.advise', { holder, respect: v.respect });
}

export function countText(v: CutdownUi): string {
  if (v.limit === null) return ct('cd.countNoLimit', { count: v.count });
  return v.toCut > 0 ? ct('cd.count', { count: v.count, limit: v.limit, toCut: v.toCut }) : ct('cd.countUnder', { count: v.count, limit: v.limit });
}
