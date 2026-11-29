// Event types the expansion process emits (X2.1.2). All public: the NFL announced applications, the
// committee's finalists, votes and awards, and the expansion draft.
import type { EventTypeDef } from '@gm/schema';

export const EXPANSION_APPLIED = 'expansion_applied';
export const EXPANSION_REVIEWED = 'expansion_reviewed';
export const EXPANSION_VOTED = 'expansion_voted';
export const EXPANSION_DRAFT_PICK = 'expansion_draft_pick';
export const LEAGUE_REALIGNED = 'league_realigned';

const CONSUMERS = ['world.expansion', 'world.loop', 'league.history', 'world.news'];

export const EXPANSION_EVENT_TYPES: readonly EventTypeDef[] = [
  // A founding group applied with `clubs` new clubs at a fee per club in cents.
  { id: EXPANSION_APPLIED, family: 'world', payloadSchema: { group: 'number', clubs: 'number', fee: 'number' }, witnessRule: 'public', lineTemplate: 'event.expansion_applied', harmClass: 'none', importedAllowed: false, minTier: 3, consumers: CONSUMERS, compactable: false },
  // The expansion committee recommended the group (1) or not (0).
  { id: EXPANSION_REVIEWED, family: 'world', payloadSchema: { group: 'number', recommended: 'number' }, witnessRule: 'public', lineTemplate: 'event.expansion_reviewed', harmClass: 'none', importedAllowed: false, minTier: 3, consumers: CONSUMERS, compactable: false },
  // The member clubs voted: yes votes, votes needed, passed (1/0), first season if awarded (0 if not).
  { id: EXPANSION_VOTED, family: 'world', payloadSchema: { group: 'number', yes: 'number', needed: 'number', passed: 'number', firstSeason: 'number' }, witnessRule: 'public', lineTemplate: 'event.expansion_voted', harmClass: 'none', importedAllowed: false, minTier: 3, consumers: CONSUMERS, compactable: false },
  // One expansion draft choice: subject is the player; to and from are team ids.
  { id: EXPANSION_DRAFT_PICK, family: 'roster', payloadSchema: { to: 'number', from: 'number', round: 'number' }, witnessRule: 'public', lineTemplate: 'event.expansion_draft_pick', harmClass: 'none', importedAllowed: false, minTier: 3, consumers: CONSUMERS, compactable: true },
  // The league took a new equal shape for the season.
  { id: LEAGUE_REALIGNED, family: 'world', payloadSchema: { season: 'number', conferences: 'number', divisions: 'number', perDivision: 'number' }, witnessRule: 'public', lineTemplate: 'event.league_realigned', harmClass: 'none', importedAllowed: false, minTier: 3, consumers: CONSUMERS, compactable: false },
];
