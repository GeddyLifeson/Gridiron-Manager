// Even divisions (Marlon 2026-11-29: a team may be founded only if enough others start with it "to keep
// divisions even"). A league shape is conferences x divisions per conference x teams per division, all
// equal. `expansionNeed` finds the fewest new teams that give the league an equal shape again, inside the
// division sizes the league allows (rule keys, sourced from the real league's observed division sizes).
// Pure arithmetic: no draws, no state.

/** An equal league shape. Teams = conferences * divisionsPerConference * teamsPerDivision. */
export interface LeagueShape {
  readonly conferences: number;
  readonly divisionsPerConference: number;
  readonly teamsPerDivision: number;
}

export interface ShapeLimits {
  /** Smallest division the league allows. */
  readonly minDivisionSize: number;
  /** Largest division the league allows. */
  readonly maxDivisionSize: number;
  /** Most teams admitted in one round (the search stops there). */
  readonly maxNewTeams: number;
}

export const teamsIn = (s: LeagueShape): number => s.conferences * s.divisionsPerConference * s.teamsPerDivision;

/** Every equal shape for `teams` with this many conferences, divisions inside the limits, fewest divisions first. */
export function equalShapes(teams: number, conferences: number, limits: Pick<ShapeLimits, 'minDivisionSize' | 'maxDivisionSize'>): LeagueShape[] {
  if (conferences < 1 || teams < 1 || teams % conferences !== 0) return [];
  const perConference = teams / conferences;
  const out: LeagueShape[] = [];
  for (let d = 1; d <= perConference; d++) {
    if (perConference % d !== 0) continue;
    const t = perConference / d;
    if (t >= limits.minDivisionSize && t <= limits.maxDivisionSize) out.push({ conferences, divisionsPerConference: d, teamsPerDivision: t });
  }
  return out;
}

/** True when the league's present team count already sits in an equal shape it allows. */
export function isEven(teams: number, conferences: number, limits: Pick<ShapeLimits, 'minDivisionSize' | 'maxDivisionSize'>): boolean {
  return equalShapes(teams, conferences, limits).length > 0;
}

export interface ExpansionNeed {
  /** New teams that must enter together (the founder's own team counts as one). */
  readonly newTeams: number;
  readonly shape: LeagueShape;
  /** True when the number of divisions per conference stays as it is (no realignment of divisions). */
  readonly keepsDivisions: boolean;
}

/**
 * The fewest new teams (at least 1) that leave the league in an equal shape, and that shape. Ties go to the
 * shape that keeps the present number of divisions per conference, then to the division size nearest the
 * present one. Null when no count up to `maxNewTeams` works.
 */
function bestShape(teams: number, conferences: number, divisionsPerConference: number, presentSize: number, limits: ShapeLimits): LeagueShape | null {
  const ranked = [...equalShapes(teams, conferences, limits)].sort((a, b) => {
    const ka = a.divisionsPerConference === divisionsPerConference ? 0 : 1;
    const kb = b.divisionsPerConference === divisionsPerConference ? 0 : 1;
    if (ka !== kb) return ka - kb;
    const da = Math.abs(a.teamsPerDivision - presentSize);
    const db = Math.abs(b.teamsPerDivision - presentSize);
    if (da !== db) return da - db;
    return a.divisionsPerConference - b.divisionsPerConference;
  });
  return ranked[0] ?? null;
}

type Present = LeagueShape | { readonly teams: number; readonly conferences: number; readonly divisionsPerConference: number };
const presentOf = (c: Present) => {
  const teams = 'teams' in c ? c.teams : teamsIn(c);
  return { teams, conferences: c.conferences, divisions: c.divisionsPerConference, size: teams / Math.max(1, c.conferences * c.divisionsPerConference) };
};

export function expansionNeed(current: Present, limits: ShapeLimits): ExpansionNeed | null {
  const p = presentOf(current);
  for (let k = 1; k <= limits.maxNewTeams; k++) {
    const shape = bestShape(p.teams + k, p.conferences, p.divisions, p.size, limits);
    if (shape) return { newTeams: k, shape, keepsDivisions: shape.divisionsPerConference === p.divisions };
  }
  return null;
}

/**
 * The shape the league takes if a group of `groupSize` new teams enters, or null when that count leaves no
 * equal shape. A group larger than the minimum is fine when it also lands on an equal shape (two pairs at once).
 */
export function groupFits(current: Present, groupSize: number, limits: ShapeLimits): LeagueShape | null {
  if (groupSize < 1 || groupSize > limits.maxNewTeams) return null;
  const p = presentOf(current);
  return bestShape(p.teams + groupSize, p.conferences, p.divisions, p.size, limits);
}
