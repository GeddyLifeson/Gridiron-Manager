// A defensive call drawn in the defense designer (G-91, football-content `defenseDesigner.DefensiveCall`), published
// to the book in the content's own defensive form (football-content `starter.DefenseDef`), so the call sheet, the
// console and the staff read it exactly as they read a shipped call. Marlon's ask (2026-11-30): the defenses he
// draws (rushes, zone drops, man) are callable and played in games, as the plays he draws are (PR 389).
//
// The tick engine does not read `slots` for such a call: it plays the designer call itself (`call`), resolved
// against each snap's real formation (world presnap-calls.ts `designed`). What the content form holds is what the
// sheet and the staff read, measured on the designer's first scout look:
// - rushers: the defenders whose job is a rush; box count: the designer's box (analysis `boxDefenders`);
// - coverage family: the designed call's own, unless the drawing turned it from zone to man or the other way, or
//   changed how many play deep in man; then it is named from the drawing (man: 0 deep cover 0, 1 deep cover 1,
//   2 deep two-man; zone: 2 deep cover 2, 3 deep cover 3, 4 deep cover 4, else other);
// - slots: the compiled jobs, one per engine role (world `engineRoles`), so a second-level rusher reads as a blitz.
import { defenseDesigner as dd, starter } from '@gm/football-content';
import type { CoverageFamily, RuleSet } from '@gm/schema';
import { season as seasons } from '@gm/world';

/** A designed defensive call in the content's form, with the designer call the engine plays. */
export interface DesignedDefenseDef extends starter.DefenseDef {
  /** The playbook id the call names (`ddesign:<designer call id>`); `id` adds the version, so a republished call is a new object. */
  readonly contentId: string;
  readonly version: number;
  /** The call as published, its id the versioned `id`: what the tick engine resolves and plays at each snap. */
  readonly call: dd.DefensiveCall;
}

const FAMILIES: ReadonlySet<string> = new Set<CoverageFamily>(['cover0', 'cover1', 'cover2', 'cover3', 'cover4', 'cover6', 'two_man', 'other']);
const MAN: ReadonlySet<string> = new Set(['cover0', 'cover1', 'two_man']);
const MAN_BY_DEEP: readonly CoverageFamily[] = ['cover0', 'cover1', 'two_man'];
const ZONE_BY_DEEP: Readonly<Record<number, CoverageFamily>> = { 2: 'cover2', 3: 'cover3', 4: 'cover4' };
/** The designer's look is drawn on the middle of the field (as the engine's presnap calls read it). */
const MID: dd.BoardSituation = { ballYd: 0, qbArm: 'right' };

/** The coverage family a resolved call plays, from its drawing (see the header). */
export function drawnFamily(res: dd.Resolution, named: string): CoverageFamily {
  const ds = res.defenders;
  const man = ds.filter((d) => d.job.kind === 'man' || d.job.kind === 'bracket').length;
  const zone = ds.filter((d) => d.job.kind === 'zone').length;
  const deep = ds.filter((d) => d.job.kind === 'zone' && d.job.rect.d0 >= 10).length;
  if (man > zone) return MAN_BY_DEEP[Math.min(deep, 2)]!;
  if (FAMILIES.has(named) && !MAN.has(named)) return named as CoverageFamily;
  return ZONE_BY_DEEP[deep] ?? 'other';
}

/** The content form of a designer call published as `contentId`, version `version`. */
export function designedDefenseDef(call: dd.DefensiveCall, contentId: string, version: number, rules: RuleSet): DesignedDefenseDef {
  const id = `${contentId}@v${version}`;
  const look = dd.LOOKS[0]!;
  const res = dd.resolve({ ...call, checks: [] }, look, MID, dd.fieldGeometry(rules));
  const compiled = dd.compileCall(res);
  const roles = seasons.engineRoles(res.defenders, seasons.DEFENSE_ROLES);
  const slots: starter.Slot[] = compiled.map((a, k) => ({
    role: roles[k] || a.role, behavior: a.behavior.type, params: a.behavior.params,
    // The content's lateral is right-positive; the compiled spot is in the play frame (left-positive).
    at: [a.preSnap.align.px, a.preSnap.align.py === 0 ? 0 : -a.preSnap.align.py], onLine: a.preSnap.onLine, concept: a.conceptId,
  }));
  return {
    id, name: call.name, coverageFamily: drawnFamily(res, call.coverage.family), package: call.package.name,
    rushers: res.defenders.filter((d) => d.job.kind === 'rush').length, boxCount: dd.boxDefenders(res).length,
    drawnAgainst: look.id, slots, intent: 'base', basis: [],
    contentId, version, call: { ...call, id },
  };
}
