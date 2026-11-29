// Metropolitan areas of the world (F-draft-circuit-0007/0008, DC-03 in app-services play/draft-circuit.ts). A
// prospect is local to a club when he went to college, or grew up, in the club's metropolitan area: such a
// visit does not count against the 30 (F-draft-circuit-0002). The metro is the OMB Metropolitan Statistical
// Area (July 2023) of the site or town, every one read three ways (football-content metro-areas.json).
import { world as worldContent } from '@gm/football-content';
import type { LiveWorld } from '../loop/types.ts';

/** The metro (OMB MSA code) a team's home place stands in, or null outside any metro. */
export function metroOfTeam(world: Pick<LiveWorld, 'placeOfTeam' | 'places'>, teamId: number): string | null {
  const placeId = world.placeOfTeam.get(teamId);
  const place = world.places.find((p) => p.id === placeId);
  if (!place) return null;
  return worldContent.metroAreas.places[worldContent.metroPlaceKey(place.latitude, place.longitude)] ?? null;
}

/** The metro a person grew up in (his hometown, "City, ST"), or null: no town, a town outside any metro, or one the three reads did not agree on. */
export function metroOfPerson(world: Pick<LiveWorld, 'people'>, personId: number): string | null {
  const town = world.people.get(personId)?.hometown;
  return town ? worldContent.metroOfTown(town) : null;
}

/**
 * Whether a prospect is local to a club (DC-03): his college (`collegeTeamId`, his pro day's school; null for
 * one already in the entry pool) or his hometown stands in the club's metro.
 */
export function isLocalTo(world: Pick<LiveWorld, 'placeOfTeam' | 'places' | 'people'>, clubTeamId: number, personId: number, collegeTeamId: number | null): boolean {
  const club = metroOfTeam(world, clubTeamId);
  if (club === null) return false;
  if (collegeTeamId !== null && metroOfTeam(world, collegeTeamId) === club) return true;
  return metroOfPerson(world, personId) === club;
}
