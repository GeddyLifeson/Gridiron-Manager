// Realignment after an expansion (the 2002 move to 32 clubs rebuilt the league as two conferences of four
// four-team divisions). Least disruption first: every existing club keeps its conference; when the number
// of divisions per conference is unchanged every existing division stays together and the new clubs join
// the nearest division with room; otherwise each conference is regrouped by geography (west to east, then
// north to south inside a band), the way the 2002 plan drew East, North, South and West divisions.
// Pure and deterministic: ties break on team id.
import { PI, dCos, dSin } from '@gm/engine-core';
import type { LeagueShape } from './shape.ts';

export interface AlignTeam {
  readonly teamId: number;
  readonly latitude: number;
  readonly longitude: number;
  /** Present conference index (0-based) or null for a new club. */
  readonly conference: number | null;
  /** Present division index inside the conference, or null. */
  readonly division: number | null;
}

/** conference -> division -> team ids (sorted). */
export type Alignment = number[][][];

const RAD = PI / 180;
/** Squared chord distance on the unit sphere: rises with great-circle distance (engine-core trig, P1.1.1). */
function chord2(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const cos = dCos, sin = dSin;
  const ax = cos(aLat * RAD) * cos(aLon * RAD), ay = cos(aLat * RAD) * sin(aLon * RAD), az = sin(aLat * RAD);
  const bx = cos(bLat * RAD) * cos(bLon * RAD), by = cos(bLat * RAD) * sin(bLon * RAD), bz = sin(bLat * RAD);
  const dx = ax - bx, dy = ay - by, dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

function centroid(ts: readonly AlignTeam[]): { lat: number; lon: number } {
  const n = Math.max(1, ts.length);
  return { lat: ts.reduce((s, t) => s + t.latitude, 0) / n, lon: ts.reduce((s, t) => s + t.longitude, 0) / n };
}

/** Splits `ts` into `groups` groups of `size` by geography: longitude bands, then latitude inside a band. */
function geoGroups(ts: readonly AlignTeam[], groups: number, size: number): number[][] {
  const byLon = [...ts].sort((a, b) => a.longitude - b.longitude || a.teamId - b.teamId);
  const out: number[][] = [];
  for (let g = 0; g < groups; g++) out.push(byLon.slice(g * size, (g + 1) * size).sort((a, b) => b.latitude - a.latitude || a.teamId - b.teamId).map((t) => t.teamId));
  return out.map((g) => [...g].sort((a, b) => a - b));
}

/**
 * The league's alignment in `shape`. Throws when the team count does not equal the shape's, or when an
 * existing conference already holds more clubs than its new size.
 */
export function realign(teams: readonly AlignTeam[], shape: LeagueShape): Alignment {
  const perConf = shape.divisionsPerConference * shape.teamsPerDivision;
  if (teams.length !== shape.conferences * perConf) throw new Error(`realign: ${teams.length} teams do not fill ${shape.conferences}x${shape.divisionsPerConference}x${shape.teamsPerDivision}`);
  const confs: AlignTeam[][] = Array.from({ length: shape.conferences }, () => []);
  for (const t of teams) if (t.conference !== null) {
    if (t.conference < 0 || t.conference >= shape.conferences) throw new Error(`realign: team ${t.teamId} in unknown conference ${t.conference}`);
    confs[t.conference]!.push(t);
  }
  confs.forEach((c, i) => { if (c.length > perConf) throw new Error(`realign: conference ${i} holds ${c.length}, more than ${perConf}`); });
  // New clubs join the conference with room whose centre is nearest; ties to the lower index.
  const fresh = teams.filter((t) => t.conference === null).sort((a, b) => a.teamId - b.teamId);
  for (const t of fresh) {
    let best = -1, bestD = Infinity;
    confs.forEach((c, i) => {
      if (c.length >= perConf) return;
      const m = c.length > 0 ? centroid(c) : { lat: t.latitude, lon: t.longitude };
      const d = chord2(t.latitude, t.longitude, m.lat, m.lon);
      if (d < bestD) { best = i; bestD = d; }
    });
    confs[best]!.push(t);
  }
  return confs.map((c) => {
    const divs = new Map<number, AlignTeam[]>();
    for (const t of c) if (t.division !== null) { const l = divs.get(t.division) ?? []; l.push(t); divs.set(t.division, l); }
    const sameCount = divs.size === shape.divisionsPerConference && [...divs.keys()].every((d) => d >= 0 && d < shape.divisionsPerConference)
      && [...divs.values()].every((l) => l.length <= shape.teamsPerDivision);
    if (!sameCount) return geoGroups(c, shape.divisionsPerConference, shape.teamsPerDivision);
    const groups: AlignTeam[][] = Array.from({ length: shape.divisionsPerConference }, (_, d) => [...(divs.get(d) ?? [])]);
    for (const t of c.filter((x) => x.division === null).sort((a, b) => a.teamId - b.teamId)) {
      let best = -1, bestD = Infinity;
      groups.forEach((g, i) => {
        if (g.length >= shape.teamsPerDivision) return;
        const m = g.length > 0 ? centroid(g) : { lat: t.latitude, lon: t.longitude };
        const d = chord2(t.latitude, t.longitude, m.lat, m.lon);
        if (d < bestD) { best = i; bestD = d; }
      });
      groups[best]!.push(t);
    }
    return groups.map((g) => g.map((t) => t.teamId).sort((a, b) => a - b));
  });
}
