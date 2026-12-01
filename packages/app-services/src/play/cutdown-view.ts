// The cutdown screen's read model (M6.4, L5.2.1, O4.2.1): the seat club's roster against its limit, the
// staff's observed grade of each player (ScoutingDesk bands only, never a true rating, MA-48), who decides
// the cut and the user's standing with that person, the requests he has filed and how the last cut went.
// Commands go back to the CutdownDesk; the cut itself runs in the world's roster cycle (cutdown.ts).
import type { personnel } from '@gm/league';
import type { loop } from '@gm/world';
import { buildRosterTable } from '../read-models/people/roster.ts';
import { displayName, jobTitle } from '../read-models/people/index.ts';
import type { Authority } from '../read-models/draft-room/authority.ts';
import type { CutdownDesk } from './cutdown-desk.ts';
import type { CutdownOutcomeReason, CutdownRequest } from './cutdown.ts';
import type { ScoutingDesk } from './scouting-desk.ts';
import { activeListKey, rosterLimits, seatObservedWorld, WORLD_ROSTER_LIST } from './team-world.ts';

/** The staff's view of one player: the mean of its attribute bands, or none when nobody has watched him. */
export type CutdownGrade =
  | { readonly state: 'graded'; readonly mean: number; readonly low: number; readonly high: number; readonly looks: number }
  | { readonly state: 'unwatched' };

export interface CutdownLine {
  readonly personId: number;
  readonly name: string;
  readonly position: string;
  readonly age: number | null;
  readonly grade: CutdownGrade;
  /** His filed request on this player, or null. */
  readonly request: { readonly ask: 'keep' | 'release'; readonly strength: personnel.Strength } | null;
  /** The last cut's outcome on this player, when he filed one. */
  readonly last: { readonly ask: 'keep' | 'release'; readonly granted: boolean; readonly reason: CutdownOutcomeReason } | null;
}

export interface CutdownView {
  readonly teamId: number;
  readonly seasonYear: number;
  readonly authority: Authority;
  /** The person who holds the roster field (name and title), or null when no job holds it (owner or administrator). */
  readonly holder: { readonly personId: number; readonly name: string; readonly title: string | null } | null;
  /** The holder's respect for him, 0 to 100 (50 with no record); 100 when he holds it himself. */
  readonly respect: number;
  readonly limit: number | null;
  readonly count: number;
  /** Players over the limit who must go at the cut (0 when at or under it, or with no limit known). */
  readonly toCut: number;
  readonly lines: readonly CutdownLine[];
  readonly insists: number;
  /** He holds the field and may hand it to his personnel man (L5.2.1). */
  readonly mayDelegate: boolean;
  readonly delegated: boolean;
  readonly lastSeason: number | null;
}

export type CutdownCommand =
  | { readonly kind: 'request'; readonly personId: number; readonly ask: 'keep' | 'release'; readonly strength: personnel.Strength }
  | { readonly kind: 'withdraw'; readonly personId: number }
  | { readonly kind: 'clear' }
  | { readonly kind: 'delegate'; readonly on: boolean };

export interface CutdownSeat {
  readonly world: loop.LiveWorld;
  readonly teamId: number;
  readonly userPersonId: number | null;
  readonly level: 'pro' | 'college';
  readonly leagueRules: { readonly values?: readonly { readonly key: string; readonly value: unknown }[] } | undefined;
}

const STRENGTHS: readonly personnel.Strength[] = ['mention', 'recommend', 'insist'];

/** The staff's grade of one player from the desk's bands: the mean over his watched attributes. */
export function cutdownGrade(scouting: ScoutingDesk, personId: number): CutdownGrade {
  const p = scouting.player(personId);
  const bands = p ? Object.values(p.attributes) : [];
  if (bands.length === 0) return { state: 'unwatched' };
  const avg = (f: (b: (typeof bands)[number]) => number): number => Math.round(bands.reduce((s, b) => s + f(b), 0) / bands.length);
  return { state: 'graded', mean: avg((b) => b.mean), low: avg((b) => b.low), high: avg((b) => b.high), looks: Math.min(...bands.map((b) => b.looks)) };
}

export function cutdownView(seat: CutdownSeat, desk: CutdownDesk, scouting: ScoutingDesk): CutdownView {
  const w = seat.world;
  // The cut takes the active list (the offseason roster before it) down to the season's limit (C5.1.1, C5.6.1).
  const limits = rosterLimits(seat.leagueRules, seat.level);
  const table = buildRosterTable(seatObservedWorld(w, seat.teamId, seat.userPersonId), seat.teamId, { limits });
  const key = activeListKey(w, seat.level);
  const rows = table.rows.filter((r) => r.list === key);
  const filed = desk.filed && desk.filed.teamId === seat.teamId ? desk.filed.requests : [];
  const byId = new Map<number, CutdownRequest>(filed.map((r) => [r.personId, r]));
  const report = desk.report && desk.report.teamId === seat.teamId ? desk.report : null;
  const outcomes = new Map((report?.outcomes ?? []).map((o) => [o.personId, o]));
  const lines: CutdownLine[] = rows.map((r) => {
    const q = byId.get(r.personId);
    const o = outcomes.get(r.personId);
    return {
      personId: r.personId, name: r.name, position: r.position, age: r.age, grade: cutdownGrade(scouting, r.personId),
      request: q ? { ask: q.ask, strength: q.strength } : null,
      last: o ? { ask: o.ask, granted: o.granted, reason: o.reason } : null,
    };
  });
  const a = desk.authorityOn(w, seat.teamId);
  const holderPerson = a.holderPersonId === null ? undefined : w.people.get(a.holderPersonId) as { name?: { first?: string; last?: string } } | undefined;
  const jobId = w.teams.find((t) => t.id === seat.teamId)?.finalSay?.roster ?? null;
  const job = jobId === null ? undefined : w.jobs.get(jobId);
  const limit = limits[WORLD_ROSTER_LIST] ?? null;
  return {
    teamId: seat.teamId, seasonYear: w.date.seasonYear, authority: a.authority,
    holder: a.holderPersonId === null ? null : { personId: a.holderPersonId, name: displayName(holderPerson?.name, a.holderPersonId), title: job ? jobTitle(job.catalogueId) : null },
    respect: Math.round(a.relationship * 100), limit, count: rows.length, toCut: limit === null ? 0 : Math.max(0, rows.length - limit),
    lines, insists: desk.countBy('insist'), mayDelegate: a.authority !== 'advise', delegated: desk.isDelegated, lastSeason: report?.season ?? null,
  };
}

/** Applies one screen command to the desk; returns whether anything changed. */
export function applyCutdownCommand(desk: CutdownDesk, teamId: number, c: CutdownCommand): boolean {
  if (c.kind === 'request') {
    if (!STRENGTHS.includes(c.strength)) return false;
    desk.request(teamId, { personId: c.personId, ask: c.ask, strength: c.strength });
  } else if (c.kind === 'withdraw') desk.withdraw(c.personId);
  else if (c.kind === 'clear') desk.clear();
  else desk.setDelegated(c.on);
  return true;
}
