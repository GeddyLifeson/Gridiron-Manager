// Event types this module emits (X2.1.2 files, registered with the G-22 registry by the integrator).
import type { EventTypeDef } from '@gm/schema';
import { RECORDS_EVENT_TYPES } from '../records/events.ts';

export const WORLD_FOUNDED = 'world_founded';
export const HISTORY_RUN_ENDED = 'history_run_ended';
export const WENT_INACTIVE = 'went_inactive';
export const RETURNED_ACTIVE = 'returned_active';
export const DIED = 'died';
export const DEADLINE_LAPSED = 'deadline_lapsed';
export const IMPORT_PLACED = 'import_placed';
export const RELEASED = 'released';
export const USER_BACKGROUND = 'user_background';
export const TEAM_FOUNDED = 'team_founded';
export const TEAM_FOLDED = 'team_folded';
/** The game that decides a competition's title was won (read by the legends pages and the record book). */
export const TITLE_WON = 'title_won';

const CONSUMERS = ['world.loop'];

export const WORLD_EVENT_TYPES: readonly EventTypeDef[] = [
  { id: WORLD_FOUNDED, family: 'world', payloadSchema: { teams: 'number', people: 'number', setup_hash: 'string' }, witnessRule: 'public', lineTemplate: 'event.world_founded', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: ['world.loop', 'league.history'], compactable: false },
  { id: HISTORY_RUN_ENDED, family: 'world', payloadSchema: { seasons: 'number', stopped_early: 'boolean', seed_step: 'number' }, witnessRule: 'none', lineTemplate: 'event.history_run_ended', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: CONSUMERS, compactable: false },
  // Teams that start and end in the world's past (loop/lifecycle.ts).
  { id: TEAM_FOUNDED, family: 'world', payloadSchema: { season: 'number' }, witnessRule: 'public', lineTemplate: 'event.team_founded', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: ['world.loop', 'league.history'], compactable: false },
  { id: TEAM_FOLDED, family: 'world', payloadSchema: { season: 'number', players: 'number' }, witnessRule: 'public', lineTemplate: 'event.team_folded', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: ['world.loop', 'league.history'], compactable: false },
  // X12.1.3: internal status changes. Football grounds only, so they may land on anyone.
  { id: WENT_INACTIVE, family: 'career', payloadSchema: { since_year: 'number' }, witnessRule: 'none', lineTemplate: 'event.went_inactive', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: ['world.loop', 'front-office.gm'], compactable: false },
  { id: RETURNED_ACTIVE, family: 'career', payloadSchema: { reason: 'string' }, witnessRule: 'none', lineTemplate: 'event.returned_active', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: ['world.loop', 'front-office.gm'], compactable: false },
  // X12.1.3 rule 2: years of life only. There is no cause field, and the type is closed to imported people.
  { id: DIED, family: 'personal', payloadSchema: { birth_year: 'number', year: 'number' }, witnessRule: 'public', lineTemplate: 'event.died', harmClass: 'personal', importedAllowed: false, minTier: 3, consumers: ['world.loop', 'people.memory', 'people.relationships'], compactable: false },
  // X12.3.1 rule 2: a deadline the user let pass, logged as his.
  { id: DEADLINE_LAPSED, family: 'career', payloadSchema: { item: 'number', kind: 'string', resolution: 'string' }, witnessRule: 'people', lineTemplate: 'event.deadline_lapsed', harmClass: 'none', importedAllowed: true, minTier: 1, consumers: ['world.loop', 'models.decisions'], compactable: false },
  // X10.4.1 rule 4: placements on the career start date.
  { id: IMPORT_PLACED, family: 'roster', payloadSchema: { kind: 'string', displaced: 'id' }, witnessRule: 'public', lineTemplate: 'event.import_placed', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: CONSUMERS, compactable: false },
  // X10.4.2: plain facts of the user's background, no labels.
  { id: USER_BACKGROUND, family: 'career', payloadSchema: { kind: 'string', season: 'number', in_world: 'boolean' }, witnessRule: 'public', lineTemplate: 'event.user_background', harmClass: 'none', importedAllowed: true, minTier: 1, consumers: ['world.loop', 'people.relationships'], compactable: false },
];

/** `released` belongs to the roster events; this row is used only where a registry does not hold it yet. */
export const RELEASED_FALLBACK: EventTypeDef = {
  id: RELEASED, family: 'roster', payloadSchema: { reason: 'string' }, witnessRule: 'public', lineTemplate: 'event.released', harmClass: 'professional_negative', importedAllowed: true, minTier: 3, consumers: CONSUMERS, compactable: false,
};

/**
 * `title_won` belongs to the league's honours; this row is used only where a registry does not hold it
 * yet. The champion team is the event's team (`where.teamId`), so no person's career counters change.
 */
export const TITLE_WON_FALLBACK: EventTypeDef = {
  id: TITLE_WON, family: 'honors', payloadSchema: { season: 'number', opponent: 'id', points: 'number', opponent_points: 'number' }, witnessRule: 'public',
  lineTemplate: 'event.title_won', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: ['world.loop', 'league.history', 'app.legends'], compactable: false,
};

/**
 * This module's types, plus `released` and `title_won` when the given ids do not already hold them, and the record
 * book's (`team_season_finished` and the label types, written by the statistics and labels steps) on the same terms.
 */
export function worldEventTypes(registeredIds: readonly string[] = []): EventTypeDef[] {
  return [
    ...WORLD_EVENT_TYPES,
    ...RECORDS_EVENT_TYPES.filter((t) => !registeredIds.includes(t.id)),
    ...(registeredIds.includes(RELEASED) ? [] : [RELEASED_FALLBACK]),
    ...(registeredIds.includes(TITLE_WON) ? [] : [TITLE_WON_FALLBACK]),
  ];
}
