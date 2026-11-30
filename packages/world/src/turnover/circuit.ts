// Other clubs' staffs on the draft circuit (gap audit 2026-11-29 item 4; F-draft-circuit-0004/0005; TO-40).
// In the spring every pro club sends its assistants to the college pro days; what they see goes to the head
// coach and general manager for the board. The user's club runs its circuit in app-services (play/draft-
// circuit.ts, the user picks his days). Here every other pro club's assistants fill their days the same way
// (DC-02 there): each takes, day by day, the pro day richest in his position groups' prospects. The result is
// how many staff looks each prospect got from the club, which `gradeContext` adds as workout evidence. Cheap
// and deterministic: no trips are stored, and one club's schedule is worked out once per grade context.
import { stream } from '@gm/engine-core';
import type { JobRecord } from '@gm/schema';
import type { LiveWorld } from '../loop/types.ts';

/** F-draft-circuit-0004 (Verified): the first and last pro day, in days before the draft. */
export const PRO_DAY_FIRST_DAYS = 52;
export const PRO_DAY_LAST_DAYS = 21;

type Group = 'QB' | 'RB' | 'WR' | 'TE' | 'OL' | 'DL' | 'LB' | 'DB' | 'specialists';

/** Staff position group of a player's position (career catalogue groups). */
export const CIRCUIT_GROUP_OF: Readonly<Record<string, Group>> = {
  QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE',
  OT: 'OL', IOL: 'OL', OG: 'OL', G: 'OL', T: 'OL', C: 'OL', OL: 'OL',
  DT: 'DL', NT: 'DL', DE: 'DL', EDGE: 'DL', DL: 'DL',
  LB: 'LB', ILB: 'LB', OLB: 'LB', MLB: 'LB',
  CB: 'DB', S: 'DB', FS: 'DB', SS: 'DB', DB: 'DB',
  K: 'specialists', P: 'specialists', LS: 'specialists',
};
const OFFENSE: readonly Group[] = ['QB', 'RB', 'WR', 'TE', 'OL'];
const DEFENSE: readonly Group[] = ['DL', 'LB', 'DB'];
const HEAD_COACH_RUNG = 8;

/** The groups a staff job evaluates: its own group; a coordinator his side; the head coach everyone. */
export function circuitGroupsOf(job: Pick<JobRecord, 'rung' | 'side' | 'positionGroup'>): ReadonlySet<string> {
  if (job.rung >= HEAD_COACH_RUNG) return new Set([...OFFENSE, ...DEFENSE, 'specialists']);
  if (job.positionGroup !== 'none') return new Set([job.positionGroup]);
  if (job.side === 'offense') return new Set(OFFENSE);
  if (job.side === 'defense') return new Set(DEFENSE);
  if (job.side === 'special_teams') return new Set(['specialists']);
  return new Set();
}

/** A school's pro day, in days before the draft (the same draw as the user's circuit, so both see one calendar). */
export function proDayOf(world: LiveWorld, season: number, schoolTeamId: number): number {
  return stream(world.seed, 'career', ['career.draftCircuit', 'pro_day', season, schoolTeamId]).int(PRO_DAY_LAST_DAYS, PRO_DAY_FIRST_DAYS);
}

export interface CircuitCalendar {
  readonly days: readonly { readonly school: number; readonly daysOut: number; readonly prospects: readonly number[] }[];
}

/** The pro days of the schools holding prospects (a prospect's school is the club rostering him; one already in the entry pool has none). */
export function circuitCalendar(world: LiveWorld, season: number, prospects: readonly number[]): CircuitCalendar {
  const want = new Set(prospects);
  const by = new Map<number, number[]>();
  for (const [teamId, ids] of world.rosters) for (const id of ids) if (want.has(id)) { const a = by.get(teamId); if (a) a.push(id); else by.set(teamId, [id]); }
  const days = [...by.keys()].sort((a, b) => a - b).map((school) => ({ school, daysOut: proDayOf(world, season, school), prospects: [...by.get(school)!].sort((a, b) => a - b) }));
  return { days };
}

/** The club whose staff the user sits on: it runs its own circuit in the career, not this one. */
export function userClub(world: LiveWorld): number | null {
  if (world.userPersonId === null) return null;
  for (const j of world.jobs.values()) if (j.holderPersonId === world.userPersonId) return j.teamId;
  return null;
}

/** Staff looks a club's assistants gave each prospect at the pro days (DC-02 rule, TO-40). */
export function clubCircuitLooks(world: LiveWorld, teamId: number, cal: CircuitCalendar): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  const jobs = [...world.jobs.values()].filter((j) => j.teamId === teamId && j.holderPersonId !== null).sort((a, b) => a.id - b.id);
  const groupOf = (id: number): string | undefined => {
    const pos = world.people.get(id)?.playing?.position;
    return pos ? CIRCUIT_GROUP_OF[pos] : undefined;
  };
  for (const j of jobs) {
    const groups = circuitGroupsOf(j);
    if (groups.size === 0) continue;
    const ranked = cal.days
      .map((d) => ({ d, mine: d.prospects.filter((id) => { const g = groupOf(id); return g !== undefined && groups.has(g); }) }))
      .filter((x) => x.mine.length > 0)
      .sort((a, b) => b.mine.length - a.mine.length || b.d.daysOut - a.d.daysOut || a.d.school - b.d.school);
    const busy = new Set<number>();
    for (const { d, mine } of ranked) {
      if (busy.has(d.daysOut)) continue;
      busy.add(d.daysOut);
      for (const id of mine) out.set(id, (out.get(id) ?? 0) + 1);
    }
  }
  return out;
}
