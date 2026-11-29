// The expansion draft: each existing club exposes a set number of players (it protects the rest), the new
// clubs take turns choosing, a club can lose only so many, and each new club takes between a floor and a
// ceiling of players. The numbers are rule keys sourced from the real drafts. Clubs protect by their own
// valuation (the caller passes it: observed grades, never true ratings, MA-48). Pure and deterministic.

export interface DraftRules {
  /** Players each existing club must leave unprotected. */
  readonly unprotectedPerClub: number;
  /** Most players one existing club can lose. */
  readonly maxTakenPerClub: number;
  /** Fewest players each new club must take. */
  readonly minPicks: number;
  /** Most players each new club may take. */
  readonly maxPicks: number;
  /**
   * Cap money (cents) that also meets the floor: in 2002 a club met it with 30 players OR 38 percent of the
   * cap in expansion-draft contracts (the Texans took 19). Null when the floor is players only.
   */
  readonly minCapCents: number | null;
}

export interface ExposedPlayer { readonly personId: number; readonly fromTeamId: number }

export interface DraftPick { readonly round: number; readonly toTeamId: number; readonly personId: number; readonly fromTeamId: number }

/**
 * Each existing club's exposed list: the `unprotectedPerClub` players it values least (ties to the higher id
 * exposed first, so the protected set is stable). A club with fewer players exposes them all.
 */
export function exposedLists(rosters: ReadonlyMap<number, readonly number[]>, clubValue: (teamId: number, personId: number) => number, rules: DraftRules): ExposedPlayer[] {
  const out: ExposedPlayer[] = [];
  for (const teamId of [...rosters.keys()].sort((a, b) => a - b)) {
    const ranked = [...rosters.get(teamId)!].sort((a, b) => clubValue(teamId, a) - clubValue(teamId, b) || b - a);
    for (const personId of ranked.slice(0, rules.unprotectedPerClub)) out.push({ personId, fromTeamId: teamId });
  }
  return out;
}

/**
 * Runs the draft. `order` is the first-round order of the new clubs (the league's coin toss); later rounds
 * alternate it (snake), as the paired 1995 draft did. A new club takes the exposed player it values most;
 * after its floor it stops when no one left is worth more than `stopBelow(teamId)`. Stops for everyone when
 * the pool runs dry or every club is at its ceiling.
 */
export function runExpansionDraft(
  order: readonly number[], exposed: readonly ExposedPlayer[], rules: DraftRules,
  newClubValue: (teamId: number, personId: number) => number, stopBelow: (teamId: number) => number,
  capOf: (personId: number) => number = () => 0,
): DraftPick[] {
  if (rules.minPicks > rules.maxPicks) throw new Error('expansion draft: floor above ceiling');
  const left = new Map(exposed.map((e) => [e.personId, e]));
  const lost = new Map<number, number>();
  const taken = new Map<number, number>(order.map((t) => [t, 0]));
  const carried = new Map<number, number>(order.map((t) => [t, 0]));
  const floorMet = (t: number) => taken.get(t)! >= rules.minPicks || (rules.minCapCents !== null && carried.get(t)! >= rules.minCapCents);
  const done = new Set<number>();
  const picks: DraftPick[] = [];
  for (let round = 1; done.size < order.length; round++) {
    const seq = round % 2 === 1 ? order : [...order].reverse();
    let any = false;
    for (const teamId of seq) {
      if (done.has(teamId)) continue;
      const have = taken.get(teamId)!;
      if (have >= rules.maxPicks) { done.add(teamId); continue; }
      let best: ExposedPlayer | null = null, bestV = -Infinity;
      for (const e of [...left.values()].sort((a, b) => a.personId - b.personId)) {
        if ((lost.get(e.fromTeamId) ?? 0) >= rules.maxTakenPerClub) continue;
        const v = newClubValue(teamId, e.personId);
        if (v > bestV) { best = e; bestV = v; }
      }
      if (!best || (floorMet(teamId) && bestV <= stopBelow(teamId))) { done.add(teamId); continue; }
      left.delete(best.personId);
      lost.set(best.fromTeamId, (lost.get(best.fromTeamId) ?? 0) + 1);
      taken.set(teamId, have + 1);
      carried.set(teamId, carried.get(teamId)! + capOf(best.personId));
      picks.push({ round, toTeamId: teamId, personId: best.personId, fromTeamId: best.fromTeamId });
      any = true;
    }
    if (!any) break;
  }
  return picks;
}

/** Problems with a finished draft against the rules (floors missed, ceilings or per-club losses broken). */
export function draftProblems(order: readonly number[], picks: readonly DraftPick[], rules: DraftRules, poolDry: boolean, capOf: (personId: number) => number = () => 0): string[] {
  const out: string[] = [];
  const by = new Map<number, number>(), lost = new Map<number, number>(), cap = new Map<number, number>();
  for (const p of picks) {
    by.set(p.toTeamId, (by.get(p.toTeamId) ?? 0) + 1); lost.set(p.fromTeamId, (lost.get(p.fromTeamId) ?? 0) + 1);
    cap.set(p.toTeamId, (cap.get(p.toTeamId) ?? 0) + capOf(p.personId));
  }
  for (const t of order) {
    const n = by.get(t) ?? 0;
    const capMet = rules.minCapCents !== null && (cap.get(t) ?? 0) >= rules.minCapCents;
    if (n > rules.maxPicks) out.push(`team ${t} took ${n}, above ${rules.maxPicks}`);
    if (n < rules.minPicks && !capMet && !poolDry) out.push(`team ${t} took ${n}, below ${rules.minPicks}`);
  }
  for (const [t, n] of lost) if (n > rules.maxTakenPerClub) out.push(`team ${t} lost ${n}, above ${rules.maxTakenPerClub}`);
  return out;
}
