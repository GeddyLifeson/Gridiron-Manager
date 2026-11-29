// Founding a club by expansion (Marlon 2026-11-29; MA-100): even league shapes, the founding group, the
// owners' vote, the expansion draft and realignment, on the NFL's real process. See README.md.
export { MODULE, PARAMS, param } from './params.ts';
export { EXPANSION_APPLIED, EXPANSION_REVIEWED, EXPANSION_VOTED, EXPANSION_DRAFT_PICK, LEAGUE_REALIGNED, EXPANSION_EVENT_TYPES } from './events.ts';
export { equalShapes, expansionNeed, groupFits, isEven, teamsIn, type LeagueShape, type ShapeLimits, type ExpansionNeed } from './shape.ts';
export { realign, type AlignTeam, type Alignment } from './realign.ts';
export { EARTH_RADIUS_MI, milesBetween, ownerNet, runVote, votesNeeded, type GeoPoint, type VoteInput, type VoteOwner, type VoteResult, type VoteWeights, type OwnerBallot } from './vote.ts';
export { draftProblems, exposedLists, runExpansionDraft, type DraftPick, type DraftRules, type ExposedPlayer } from './draft.ts';
export {
  apply, applicationProblems, committeeReview, feeShareCents, openGroup, openMarkets, pitchChance, pitchPartner, recordVote, reform, setOwnership, shapeAfter, territoryConflicts,
  type FoundingGroup, type FoundingRules, type FoundingStage, type LeagueNow, type Market, type Ownership, type PartnerGroup, type PitchWeights,
} from './founding.ts';
