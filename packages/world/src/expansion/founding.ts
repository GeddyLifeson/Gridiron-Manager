// Founding a team (Marlon 2026-11-29): the user leads a founding group the way the NFL's expansion clubs were
// founded. The steps follow the real process (F-expansion rows): a group with a controlling owner who holds
// the league's minimum equity, a market and a stadium plan, an application, review by the league's expansion
// committee, a vote of the member clubs (three-fourths), the award, the fee shared by the existing clubs, a
// lead time of seasons, the expansion draft, then the first season in a realigned league. Marlon's rule on
// top: a group enters only with enough other groups that the divisions stay even (shape.ts), so the user
// must convince founders in other markets too. Precedents for a coach founding a team: Lamar Hunt recruiting
// the AFL's charter owners, Paul Brown as part owner, general manager and head coach of the Bengals.
// Pure: the binding supplies places, teams, draws and rule values.
import { groupFits, type LeagueShape, type ShapeLimits } from './shape.ts';
import { milesBetween, type GeoPoint } from './vote.ts';

export type FoundingStage = 'forming' | 'applied' | 'recommended' | 'not_recommended' | 'awarded' | 'rejected' | 'drafted' | 'playing' | 'withdrawn';

export interface Market extends GeoPoint {
  readonly placeId: number;
  readonly name: string;
  /** 1 to 5 market tier (content). */
  readonly marketTier: number;
}

export interface PartnerGroup {
  readonly marketPlaceId: number;
  committed: boolean;
  /** Pitches made to this group (each costs the user time; see params). */
  pitches: number;
}

export interface Ownership {
  /** Who holds control: the user himself or an investor he brought in. */
  readonly controller: 'user' | 'investor' | null;
  /** Controlling owner's equity share, 0 to 1. */
  readonly controllerEquity: number;
  /** The user's own equity share, 0 to 1 (Paul Brown held about a tenth). */
  readonly userEquity: number;
}

export interface FoundingGroup {
  readonly id: number;
  readonly leadPersonId: number;
  readonly competitionId: number;
  readonly market: Market;
  stadium: 'existing' | 'new' | null;
  ownership: Ownership;
  readonly partners: PartnerGroup[];
  stage: FoundingStage;
  readonly openedSeason: number;
  appliedSeason: number | null;
  votedSeason: number | null;
  firstSeason: number | null;
  /** Fee per club fixed at application, cents. */
  feePerClubCents: number | null;
  /** Investor pitches made (looking for a controlling owner). */
  investorPitches: number;
}

export interface FoundingRules {
  /** Controlling owner's minimum equity (rule key). */
  readonly minControllerEquity: number;
  /** Home territory radius, miles (rule key). */
  readonly homeTerritoryMiles: number;
  /** Seasons from award to first season (rule key, from the 1995 pair). */
  readonly awardToFirstSeason: number;
  readonly shape: ShapeLimits;
}

/** Markets with no club of the league: every place not holding a member club, best market tier first. */
export function openMarkets(places: readonly Market[], clubPlaceIds: ReadonlySet<number>): Market[] {
  return places.filter((p) => !clubPlaceIds.has(p.placeId)).sort((a, b) => b.marketTier - a.marketTier || a.placeId - b.placeId);
}

/** Member clubs whose home territory a market falls inside (they will vote no). */
export function territoryConflicts(market: GeoPoint, clubs: readonly (GeoPoint & { readonly teamId: number })[], radiusMiles: number): number[] {
  return clubs.filter((c) => milesBetween(c, market) <= radiusMiles).map((c) => c.teamId).sort((a, b) => a - b);
}

export function openGroup(id: number, leadPersonId: number, competitionId: number, market: Market, season: number): FoundingGroup {
  return {
    id, leadPersonId, competitionId, market, stadium: null, ownership: { controller: null, controllerEquity: 0, userEquity: 0 },
    partners: [], stage: 'forming', openedSeason: season, appliedSeason: null, votedSeason: null, firstSeason: null,
    feePerClubCents: null, investorPitches: 0,
  };
}

export interface PitchWeights {
  /** Chance with no reputation in the worst market. */
  readonly base: number;
  /** Added at full reputation (0 to 1 scale). */
  readonly reputation: number;
  /** Added in the best market tier against the worst. */
  readonly market: number;
  /** Lost per earlier pitch to the same group (they tire of being asked). */
  readonly repeat: number;
}

/** Chance one pitch commits a partner group (or an investor). Clamped to [0, 1]. */
export function pitchChance(reputation: number, marketTier: number, earlierPitches: number, w: PitchWeights): number {
  const p = w.base + w.reputation * Math.min(1, Math.max(0, reputation)) + w.market * (Math.min(5, Math.max(1, marketTier)) - 1) / 4 - w.repeat * earlierPitches;
  return Math.min(1, Math.max(0, p));
}

/** One pitch to a partner group in `market`; `u` is a uniform draw. Adds the group if new. */
export function pitchPartner(g: FoundingGroup, market: Market, reputation: number, u: number, w: PitchWeights): boolean {
  if (g.stage !== 'forming') throw new Error(`group ${g.id}: pitches only while forming`);
  if (market.placeId === g.market.placeId) throw new Error('a partner needs a different market');
  let p = g.partners.find((x) => x.marketPlaceId === market.placeId);
  if (!p) { p = { marketPlaceId: market.placeId, committed: false, pitches: 0 }; g.partners.push(p); }
  if (p.committed) return true;
  const ok = u < pitchChance(reputation, market.marketTier, p.pitches, w);
  p.pitches++;
  if (ok) p.committed = true;
  return ok;
}

/**
 * Sets who controls the group. `investor` brings in a controlling owner (the pitch is drawn by the caller);
 * `user` means the user holds control himself (he must afford the stake).
 */
export function setOwnership(g: FoundingGroup, o: Ownership): void {
  if (o.controllerEquity < 0 || o.controllerEquity > 1 || o.userEquity < 0 || o.userEquity > 1) throw new Error('equity outside 0 to 1');
  if (o.controller === 'user' && o.userEquity < o.controllerEquity) throw new Error('a controlling user holds at least the controlling stake');
  if (o.controller === 'investor' && o.userEquity + o.controllerEquity > 1) throw new Error('stakes above 100 percent');
  g.ownership = o;
}

export interface LeagueNow { readonly teams: number; readonly conferences: number; readonly divisionsPerConference: number }

/** Everything that stops the group applying now, in plain words. Empty when it may apply. */
export function applicationProblems(g: FoundingGroup, league: LeagueNow, rules: FoundingRules): string[] {
  const out: string[] = [];
  if (g.stage !== 'forming') out.push(`the group is ${g.stage}, not forming`);
  if (g.ownership.controller === null) out.push('no controlling owner');
  else if (g.ownership.controllerEquity < rules.minControllerEquity) out.push(`the controlling owner holds ${(g.ownership.controllerEquity * 100).toFixed(0)} percent; the league requires ${(rules.minControllerEquity * 100).toFixed(0)}`);
  if (g.stadium === null) out.push('no stadium plan');
  const group = 1 + g.partners.filter((p) => p.committed).length;
  if (!groupFits(league, group, rules.shape)) out.push(`${group} new club(s) would leave the divisions uneven`);
  return out;
}

/** The league shape after this group (with its committed partners) enters, or null. */
export function shapeAfter(g: FoundingGroup, league: LeagueNow, rules: FoundingRules): LeagueShape | null {
  return groupFits(league, 1 + g.partners.filter((p) => p.committed).length, rules.shape);
}

/** Applies: fixes the fee and the season. Throws on any application problem. */
export function apply(g: FoundingGroup, league: LeagueNow, rules: FoundingRules, season: number, feePerClubCents: number): void {
  const p = applicationProblems(g, league, rules);
  if (p.length > 0) throw new Error(`group ${g.id} cannot apply: ${p.join('; ')}`);
  g.stage = 'applied'; g.appliedSeason = season; g.feePerClubCents = feePerClubCents;
}

/** The committee's review: it recommends when the owners' net value (before draws) clears its bar. */
export function committeeReview(g: FoundingGroup, net: number, bar: number): void {
  if (g.stage !== 'applied') throw new Error(`group ${g.id}: review needs an application`);
  g.stage = net >= bar ? 'recommended' : 'not_recommended';
}

/** Records the vote. A pass awards the franchise with its first season `awardToFirstSeason` later. */
export function recordVote(g: FoundingGroup, passed: boolean, season: number, rules: FoundingRules): void {
  if (g.stage !== 'recommended' && g.stage !== 'not_recommended') throw new Error(`group ${g.id}: vote needs a committee review`);
  g.votedSeason = season;
  if (passed) { g.stage = 'awarded'; g.firstSeason = season + rules.awardToFirstSeason; } else g.stage = 'rejected';
}

/** A rejected group may form again the next season (partners stay committed; the application lapses). */
export function reform(g: FoundingGroup): void {
  if (g.stage !== 'rejected' && g.stage !== 'not_recommended') throw new Error(`group ${g.id}: only a turned-down group reforms`);
  g.stage = 'forming'; g.appliedSeason = null; g.feePerClubCents = null;
}

/** Each existing club's share of the fees (paid equally by member club, F-expansion-0035). */
export function feeShareCents(feePerClubCents: number, newClubs: number, members: number): number {
  return Math.floor((feePerClubCents * newClubs) / members);
}
