// Team rivalries formed by play (X7.1.1 rule 3), bound to the live world. The world starts with its seeded
// rivals (U4 content pairs and every division pair, generation/structures.ts). This adds the ones play makes:
// two teams become rivals after 3 meetings with an X4.1.1 stakes score of 15 or more inside 6 seasons
// (`relationships.rivalryTrigger`). A meeting's stakes come from the X4.1.1 content table: a postseason game is
// `playoff`, the game that decides the title is `title`; a regular game has no stakes term, so only postseason
// meetings can form a rivalry. The world's postseason is a bracket at both levels (no bowl rows), so `bowl` is unused. The rival goes on both teams' `rivalTeamIds`, which
// is what the game day reads (a rival game is a high-stakes game, I1.6.1 and C3).
//
// Not done here: the `rival` tie row and the `rivalry_formed` event (the log has no registered type for it yet);
// the rivalry is held as the team list plus the meetings that formed it, which is enough to replay it.
import { awards } from '@gm/league';
import { relationships } from '@gm/people';
import type { LiveWorld } from '../loop/types.ts';
import { stateOf } from './shared.ts';

/** `LiveWorld.systemState` key. */
export const RIVALS_KEY = 'people.rivals';

/** [lower team id, higher team id, season, game id, stakes]. */
export type RivalMeeting = [number, number, number, number, number];

export interface RivalsState {
  /** Meetings with stakes inside the trigger window, oldest first. */
  meetings: RivalMeeting[];
  /** Season and count of `world.results` rows already read this season. */
  readSeason: number;
  readCount: number;
  /** Pairs formed by play, as [lo, hi, season formed, game id that completed it]. */
  formed: [number, number, number, number][];
}

export function rivalsOf(world: LiveWorld): RivalsState {
  return stateOf<RivalsState>(world, RIVALS_KEY, () => ({ meetings: [], readSeason: world.date.seasonYear, readCount: 0, formed: [] }));
}

/** X4.1.1 stakes of one game from the content table (0 for a regular game). */
export function meetingStakes(kind: 'regular' | 'postseason', title: boolean): number {
  const t = awards.NOTABILITY_CONTENT.stakes;
  if (title) return t['title'] ?? 0;
  return kind === 'postseason' ? t['playoff'] ?? 0 : 0;
}

/** True when the two teams are rivals now (seeded or formed). */
export function areRivals(world: LiveWorld, teamId: number, otherTeamId: number): boolean {
  return world.teams.find((t) => t.id === teamId)?.rivalTeamIds.includes(otherTeamId) ?? false;
}

/**
 * Read this season's new game rows, keep the meetings with stakes, and form any rivalry they complete. Safe to call
 * every pass: it reads each result row once. Returns the number of rivalries formed by this call.
 */
export function formRivalries(world: LiveWorld): number {
  const s = rivalsOf(world);
  const season = world.date.seasonYear;
  if (s.readSeason !== season) { s.readSeason = season; s.readCount = 0; }
  const fresh = world.results.slice(s.readCount);
  s.readCount = world.results.length;
  if (fresh.length === 0) return 0;
  const touched = new Set<string>();
  for (const g of fresh) {
    const stakes = meetingStakes(g.kind, g.title);
    if (stakes < relationships.rp('rival.minStakes')) continue;
    const lo = Math.min(g.homeTeamId, g.awayTeamId), hi = Math.max(g.homeTeamId, g.awayTeamId);
    s.meetings.push([lo, hi, g.seasonYear, g.gameId, stakes]);
    touched.add(`${lo}:${hi}`);
  }
  // Meetings older than the window can never complete a rivalry again.
  const span = relationships.rp('rival.windowSeasons');
  s.meetings = s.meetings.filter((m) => season - m[2] < span);
  let formed = 0;
  for (const k of [...touched].sort()) {
    const [lo, hi] = k.split(':').map(Number) as [number, number];
    if (areRivals(world, lo, hi)) continue;
    const meetings = s.meetings.filter((m) => m[0] === lo && m[1] === hi)
      .map((m) => ({ eventId: m[3], date: { seasonYear: m[2], dayIndex: 0 }, stakes: m[4] }));
    const trigger = relationships.rivalryTrigger(meetings);
    if (trigger === null) continue;
    const a = world.teams.find((t) => t.id === lo), b = world.teams.find((t) => t.id === hi);
    if (!a || !b) continue;
    a.rivalTeamIds.push(hi); a.rivalTeamIds.sort((x, y) => x - y);
    b.rivalTeamIds.push(lo); b.rivalTeamIds.sort((x, y) => x - y);
    s.formed.push([lo, hi, season, trigger]);
    formed++;
  }
  return formed;
}
