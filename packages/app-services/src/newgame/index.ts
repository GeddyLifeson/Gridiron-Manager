// The new-game flow (Marlon 2026-11-26; X10.1, X10.3, E1.7): coach, history length, the history played
// with progress, the review in the legends browser, rerun with a fresh seed, then the career start.
export { appWorldContent, type AppWorldContent } from './content.ts';
export { bindDraft, draftSetup, type DraftSetupInput, type DraftParts, type BindingOptions } from './binding.ts';
export { FALLBACK_BAKED, MEASURED_SECONDS_PER_SEASON_SMALL, MEASURED_SECONDS_PER_SEASON_STANDARD, bakedFingerprint, type BakedHistory, type LeagueShape } from './baked.ts';
export {
  GAME_VERSION, RULE_SET_OF_LEVEL, HISTORY_RESOLVER, historyChoices, worldChoiceProblems, estimate, runDraft, reviewOf, creationWorld, seatableCreationTeams, coachRules, validateCoach, startCareer, isSandboxWorld, SANDBOX_WORLD_KEY, rebuildMismatch, entrySeatTeamId,
  type HistoryChoice, type WorldChoice, type Estimate, type Progress, type RecentGame, type Draft, type DraftReview, type ReviewTeam, type ReviewSeason, type ReviewCoach,
  type ReviewHall, type CareerStart, type CareerRecipe, type StartResult, type StartOptions, type CreationChoices, type CreationValidation, coachCards,
} from './session.ts';
export { draftLegends, draftSearchIndex, type DraftLegendsData, type DraftLegendsQuery, type DraftLink, type PastGame } from './legends.ts';
export { competitionLabel, eventLine, eventLineKeys, lineTextOf, plainWords, valueWords, wordParams } from './event-lines.ts';
export {
  createHandler, workerClient, serveWorker, inlineClient,
  type CoachOptions, type HandlerOptions, type Request, type Message, type StartReply, type WorkerLike, type StartOutcome, type StartedWorld, type NewGameClient,
} from './client.ts';
export { WORLD_EVENT_TYPES, worldLogInput } from './event-types.ts';
export { startPastPool, serveHelper, canPool, createPastRunner, type PastPool, type PastJob, type PastResult, type HelperWorker } from './parallel.ts';
