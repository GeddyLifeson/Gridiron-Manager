// Accepted film corrections reach the week (N1.5.1: "Accepted items appear in the week's meetings (H4) and
// practice plan (H3)"). The correction's suggested fix says where it is carried out:
//   meeting_cutup, simpler_rule   the next team, unit or position meeting of the week (H4): the cut-up is shown,
//                                 or the simpler rule told, and the item counts as taught there;
//   walkthrough                   the next practice's walkthrough periods (H3), or else the week's walkthrough
//                                 block (H1.1.1), whichever comes first;
//   individual_drill              the next practice's individual periods (H3);
//   drop_play, change_call        the coach's own work (game plan, G5/G6), not a player meeting or practice: these
//                                 stay on the list for him and are never marked taught here.
// In practice the item's players are flagged for correction in a period of the right kind where they practise
// (H3.6.2 `Period.corrections`), at most the G-65 limit of flags per period (`position_coach_corrections`); the
// practice resolver then gives the flagged players its correction bonus on that period's knowledge and technique
// work (league practice resolve.ts). A player who is in no such period (or is not on the practice roster under
// the film's id) is not flagged, and the item waits for the next practice.
// Not here (DECISIONS.md): the D9 knowledge repair of a meeting (D9 knowledge is not in the season yet). The engine
// effect "a corrected error repeats less over the next four games" is the film room's repeatScales (film-room.ts).
import { practice as pr } from '@gm/league';
import type { Correction, CorrectionFix } from '../read-models/film/index.ts';

/** One accepted correction not yet carried out, keyed across games (correction ids repeat from game to game). */
export interface WeekCorrection {
  /** `${gameId}:${correction id}`. */
  readonly key: string;
  readonly gameId: number;
  readonly id: string;
  readonly unit: Correction['unit'];
  readonly concept: string;
  readonly cause: Correction['cause'];
  readonly fix: CorrectionFix;
  readonly personIds: readonly number[];
}

/** Where and when an accepted correction was carried out. */
export interface CorrectionTaught {
  readonly how: 'meeting' | 'practice';
  readonly season: number;
  readonly week: number;
  /** The meeting block id, or the practice's id. */
  readonly at: string;
  /** Games on film when it was carried out (the film room sets it): the correction is in force for the next games. */
  readonly gamesFiled?: number;
}

/** What the week asks of the film room: the accepted items still to carry out, and a note when some are carried out. */
export interface CorrectionFeed {
  pending(): readonly WeekCorrection[];
  taught(keys: readonly string[], t: CorrectionTaught): void;
}

export const MEETING_FIXES: ReadonlySet<CorrectionFix> = new Set(['meeting_cutup', 'simpler_rule']);
const PRACTICE_KIND: Readonly<Partial<Record<CorrectionFix, pr.PeriodKind>>> = { walkthrough: 'walkthrough', individual_drill: 'individual' };

export const correctionKey = (gameId: number, id: string): string => `${gameId}:${id}`;

/** Where an item is carried out: a meeting, a practice period kind, or the coach's own work. */
export function fixPlace(fix: CorrectionFix): 'meeting' | pr.PeriodKind | 'coach' {
  if (MEETING_FIXES.has(fix)) return 'meeting';
  return PRACTICE_KIND[fix] ?? 'coach';
}

/**
 * The items a meeting block carries out (H4.1.1 types). Team and leadership meetings take every unit's items; a
 * unit or position meeting the units its attendees belong to (league week ATTENDEE_GROUPS: offense and
 * quarterbacks are offense, defense is defense), and the special teams meeting (led by the special teams
 * coordinator) the kicking game's items. A meeting that names no unit takes none.
 */
export function meetingItems(items: readonly WeekCorrection[], block: { readonly type: string; readonly attendees: readonly string[]; readonly leader: string }): WeekCorrection[] {
  return blockItems(items, block, MEETING_FIXES);
}

/**
 * The items a walkthrough block of the week carries out (H1.1.1 walkthrough block): walkthrough-fix items of the
 * units it gathers. The staff's standard practice has no walkthrough period, so this is where those reps happen
 * when the user's practice plan has none either.
 */
export function walkthroughItems(items: readonly WeekCorrection[], block: { readonly type: string; readonly attendees: readonly string[]; readonly leader: string }): WeekCorrection[] {
  return blockItems(items, block, WALKTHROUGH_FIX);
}

const WALKTHROUGH_FIX: ReadonlySet<CorrectionFix> = new Set(['walkthrough']);

function blockItems(items: readonly WeekCorrection[], block: { readonly attendees: readonly string[]; readonly leader: string }, fixes: ReadonlySet<CorrectionFix>): WeekCorrection[] {
  const meet = items.filter((c) => fixes.has(c.fix) && c.personIds.length > 0);
  const units = new Set<Correction['unit']>();
  for (const a of block.attendees) {
    if (a === 'team' || a === 'leaders') { units.add('offense'); units.add('defense'); units.add('special_teams'); }
    else if (a === 'offense' || a === 'quarterbacks') units.add('offense');
    else if (a === 'defense') units.add('defense');
  }
  if (block.leader === 'st_coordinator') { units.clear(); units.add('special_teams'); }
  return meet.filter((c) => units.has(c.unit));
}

/** The practice's periods of one kind, by number. */
function periodsOfKind(practice: pr.Practice, kind: pr.PeriodKind): Set<number> {
  const out = new Set<number>();
  for (const per of practice.periods) {
    let k: pr.PeriodKind | null = null;
    try { k = pr.periodType(per.type).kind; } catch { k = null; }
    if (k === kind) out.add(per.number);
  }
  return out;
}

/**
 * The practice with the items' players flagged for correction (H3.6.2). Each item's players go into the first
 * period of its kind where they practise, while that period has room under `limit` flags. An item counts as
 * carried out when at least one of its players was flagged. Returns the new practice and the keys carried out.
 */
export function withCorrections(practice: pr.Practice, items: readonly WeekCorrection[], playersOf: (per: pr.Period) => readonly string[], limit: number): { practice: pr.Practice; placed: string[] } {
  const flags = new Map<number, string[]>(practice.periods.map((p) => [p.number, [...(p.corrections ?? [])]]));
  const players = new Map<number, ReadonlySet<string>>(practice.periods.map((p) => [p.number, new Set(playersOf(p))]));
  const placed: string[] = [];
  for (const c of items) {
    const kind = PRACTICE_KIND[c.fix];
    if (!kind) continue;
    const allowed = periodsOfKind(practice, kind);
    let any = false;
    for (const personId of c.personIds) {
      const id = String(personId);
      for (const per of practice.periods) {
        if (!allowed.has(per.number) || !players.get(per.number)!.has(id)) continue;
        const f = flags.get(per.number)!;
        if (f.includes(id)) { any = true; break; }
        if (f.length >= limit) continue;
        f.push(id); any = true; break;
      }
    }
    if (any) placed.push(c.key);
  }
  const periods = practice.periods.map((p) => {
    const f = flags.get(p.number)!;
    return f.length === (p.corrections ?? []).length ? p : { ...p, corrections: f };
  });
  return { practice: { ...practice, periods }, placed };
}
