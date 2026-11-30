// The home club's field for a world game (J12 venue): its surface type is what the engine reads for footing,
// ball bounces and the J10.6.1 surface term of the injury hazard. Neutral sites are not modelled yet: every
// world game is played at the home club's venue.
import type { LiveWorld } from '../../loop/types.ts';

/** Surface type of the home club's venue, or null when the club or venue is not in the world. */
export function homeSurfaceOf(world: Pick<LiveWorld, 'teams' | 'venues'>, homeTeamId: number): string | null {
  const team = world.teams.find((t) => t.id === homeTeamId);
  if (!team) return null;
  return world.venues.find((v) => v.id === team.homeVenueId)?.surfaceType ?? null;
}
