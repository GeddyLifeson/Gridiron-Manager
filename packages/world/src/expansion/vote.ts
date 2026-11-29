// The league vote on an expansion group (the member clubs vote; the share needed is a rule key). Each
// existing owner weighs what he gains against what he gives up, in units of one club's yearly shared
// revenue so the model holds at any money scale:
//   gain  = the fee paid by each new club, split among the existing clubs (fee * k / n)
//   loss  = his slice of shared revenue shrinks from 1/n to 1/(n+k) for `horizonYears`
// plus the committee's recommendation and a stadium plan, and a draw for everything else he weighs. An owner
// whose home territory an applicant's market falls inside votes no (territorial rights). Pure: the caller
// passes one uniform draw per owner (J13 stream in the binding).
import { dAtan2, dCos, dSin, dSqrt, PI } from '@gm/engine-core';

export interface GeoPoint { readonly latitude: number; readonly longitude: number }

/** Mean Earth radius in statute miles (IUGG mean radius 6,371.0088 km / 1.609344). Physical constant. */
export const EARTH_RADIUS_MI = 3958.7613;

/** Great-circle distance in statute miles (haversine, engine-core math). */
export function milesBetween(a: GeoPoint, b: GeoPoint): number {
  const r = PI / 180;
  const dLat = (b.latitude - a.latitude) * r, dLon = (b.longitude - a.longitude) * r;
  const sLat = dSin(dLat / 2), sLon = dSin(dLon / 2);
  const h = sLat * sLat + dCos(a.latitude * r) * dCos(b.latitude * r) * sLon * sLon;
  return 2 * EARTH_RADIUS_MI * dAtan2(dSqrt(h), dSqrt(Math.max(0, 1 - h)));
}

export interface VoteOwner extends GeoPoint { readonly teamId: number }

export interface VoteWeights {
  /** Value of the committee recommending the group, in club-years of shared revenue. */
  readonly committee: number;
  /** Value of a financed new stadium in the plan, in the same units. */
  readonly stadium: number;
  /** Spread of everything else an owner weighs (standard deviation of a normal draw), same units. */
  readonly spread: number;
}

export interface VoteInput {
  readonly owners: readonly VoteOwner[];
  /** Markets of every applicant in the group voted on together. */
  readonly markets: readonly GeoPoint[];
  /** Fee each new club pays, in cents. */
  readonly feePerClubCents: number;
  /** One club's yearly share of league-shared revenue, in cents (> 0). */
  readonly sharedRevenuePerClubCents: number;
  /** Years an owner looks ahead when he weighs the smaller share. */
  readonly horizonYears: number;
  /** Home territory radius in miles (rule key). */
  readonly homeTerritoryMiles: number;
  /** Share of member clubs whose yes votes admit (rule key, e.g. 0.75). */
  readonly approvalShare: number;
  readonly committeeRecommends: boolean;
  /** True when every applicant has a financed new stadium in its plan. */
  readonly newStadiums: boolean;
  readonly weights: VoteWeights;
}

export interface OwnerBallot {
  readonly teamId: number;
  readonly yes: boolean;
  /** 'territory' when an applicant's market lies in his home territory. */
  readonly reason: 'territory' | 'weighed';
  /** His net value before the draw, club-years of shared revenue. */
  readonly net: number;
}

export interface VoteResult {
  readonly ballots: readonly OwnerBallot[];
  readonly yes: number;
  readonly needed: number;
  readonly passed: boolean;
}

/** Yes votes needed: the share of member clubs, rounded up (three-fourths of 32 is 24). */
export function votesNeeded(members: number, share: number): number {
  return Math.ceil(members * share - 1e-9);
}

/** Net value for one owner before the draw (club-years of shared revenue). */
export function ownerNet(input: Omit<VoteInput, 'owners' | 'markets' | 'homeTerritoryMiles' | 'approvalShare'>, members: number, newClubs: number): number {
  const rev = input.sharedRevenuePerClubCents;
  if (!(rev > 0)) throw new Error('vote: shared revenue per club must be above 0');
  const gain = (input.feePerClubCents * newClubs) / members / rev;
  const loss = input.horizonYears * (1 - members / (members + newClubs));
  return gain - loss + (input.committeeRecommends ? input.weights.committee : 0) + (input.newStadiums ? input.weights.stadium : 0);
}

/**
 * The vote. `normalFor(teamId)` returns that owner's standard normal draw (the binding's stream). Owners are
 * taken in team-id order.
 */
export function runVote(input: VoteInput, normalFor: (teamId: number) => number): VoteResult {
  const owners = [...input.owners].sort((a, b) => a.teamId - b.teamId);
  const n = owners.length, k = input.markets.length;
  if (n === 0 || k === 0) throw new Error('vote: needs owners and at least one applicant');
  const net = ownerNet(input, n, k);
  const ballots = owners.map((o): OwnerBallot => {
    const invaded = input.markets.some((m) => milesBetween(o, m) <= input.homeTerritoryMiles);
    if (invaded) return { teamId: o.teamId, yes: false, reason: 'territory', net };
    return { teamId: o.teamId, yes: net + input.weights.spread * normalFor(o.teamId) > 0, reason: 'weighed', net };
  });
  const yes = ballots.filter((b) => b.yes).length;
  const needed = votesNeeded(n, input.approvalShare);
  return { ballots, yes, needed, passed: yes >= needed };
}
