// The season session the browser app plays a season and its games through (handoff "Let the player start and play a game", item A).
export { SeasonPlay, ALL_UNITS, contentKeyOfWorldTeam, type WorldTeams, type WorldSeasonOptions, type SeasonPlayOptions, type SeasonPlaySave, type SeatGame, type SeatGameMods, type GameHost, type SeasonToday, type StandingRow } from './season-session.ts';
export {
  createOtherGameRunner, createWorldGameRunner, inlinePool, workerPool, serveWeekWorker, jobOfContext,
  type OtherGameJob, type WorldGameJob, type OtherGameResult, type WeekPool, type WeekProgress, type PoolWorker, type WorkerRequest, type WorkerReply,
} from './other-games.ts';
export { CareerYear, seasonSeedHex, type CareerYearOptions, type CareerYearSave, type CareerYearView } from './career-year.ts';
export { encodePlain, decodePlain } from './plain.ts';
export { PracticeDesk, practiceRules, assignContextOf, STAFF_WEEK, PRACTICE_SHAPES, type PracticePlan, type PlanCheck, type PracticeRecord, type PracticeDeskSave, type PracticeLevel } from './practice-desk.ts';
export { ScoutingDesk, GAME_SNAPS, type ScoutingDeskSave, type ObservedPlayer } from './scouting-desk.ts';
export { RecruitingDesk, type QueuedAct, type ActRecord, type RecruitingDeskSave } from './recruiting-desk.ts';
export { writeCareerYear, readCareerYear, readLiveWorldMeta, LIVE_WORLD_TABLE, LIVE_WORLD_BLOB_TABLE, LIVE_WORLD_SAVE_VERSION, type LiveWorldMeta } from './career-save.ts';
export { seatTeamFromDepth, engineUnits, slotOrder, simPlayerFromPerson, SLOTS, type SeatDepth, type SeatTeam, type EngineUnitMap } from './seat-depth.ts';
// The generated world as the seat sees it, for the team screens (handoff item 2c).
export { seatDelegation, seatDelegationInputs, saveSeatDelegation, awakeWeekHours, DELEGATION_KEY } from './team-delegation.ts';
export { seatCapView, ruleSetOf, provenanceFrom } from './team-cap.ts';
export { seatChart, seatDepthInput, seatDepthView, editSeatDepth, seatDepthOf, DEPTH_CHART_KEY, type SeatDepthOptions } from './team-depth.ts';
export { liveWorldTables, seatObserver, seatObservedWorld, teamCircle, rosterLimits, WORLD_ROSTER_LIST } from './team-world.ts';
export { FootballDesk, bookContent, installUnits, normalPracticeDays, type FootballDeskOptions, type FootballDeskSave, type DeskResult, type DeskSide, type InstallMode } from './football-desk.ts';
export { PlayDesignerDesk, type PlayDesignerDeskOptions, type PublishedPlay, type PlayDesignerSave } from './play-designer-desk.ts';
export { DECISION_LOG_KEY, decisionLogOf, appendGameLog, gameLogOf, type DecisionLogStore, type StoredGameLog } from './decision-store.ts';
export { encodeDeskValue, decodeDeskValue, DESK_SAVE_VERSION } from './desk-save.ts';
export { seatRosterMovesView, seatRosterIntent, seatPowerInput, clubPower, headCoachOf, userHeadsClub, seatWeek, submittedList, GAME_DAY_LIST_KEY, STREAM_POWER, type SeatRosterArgs, type SeatRosterIntent, type SeatRosterOutcome } from './team-roster-moves.ts';
export { seatRecruitingView, seatRecruitingIntent, recruitingRights, type SeatRecruitingArgs, type SeatRecruitingIntent, type BoardFilter } from './team-recruiting.ts';
export { OffseasonDesk, seatGmPower, seatDraftRoomView, seatSigningsView, type OffseasonDeskSave, type OffseasonList, type SeatDraftArgs, type SigningLine, type SeatSigningsView } from './offseason-desk.ts';
export { seatLiveDraftView, seatLiveDraftAct, seatMarketView, seatMarketAct, type SeatLiveArgs, type LiveDraftAct, type LiveDraftResult, type MarketAct, type MarketResult, type LiveRefusal } from './offseason-live.ts';
export { LiveDraftRoom, poolChart, type LiveDraftSave, type ProposalAnswer } from './live-draft.ts';
export { FreeAgentMarket, askOf, type MarketPhase, type Terms, type OwnExpiring, type MarketPlayer, type Talk, type OfferReply, type FaMarketSave, type MarketCtx } from './fa-market.ts';
export { PARAMS as LIVE_MARKET_PARAMS, liveParam } from './live-market-params.ts';
// The staff work week (S3.1.1; gap audit 2026-11-29 item 1): every staff's duties graded against the season's film.
export {
  runStaffWorkWeek, userTasks, userForm, handIn, workRecordOf, staffWorkState, openWeek, filmWeek, STAFF_WORK_KEY,
  type StaffWeekContext, type StaffWorkState, type SeasonFilm, type OpenWeek, type OpenTeamWeek, type UserWeek, type UserProduct, type FamilyRecord, type HandInResult,
} from './staff-work-desk.ts';
export { LiveSeat, shownLook, chartTruth, CHART_PAD, seatDayOf, seatRoleOf, seatRulesOf, staffSeatsOf, keepForRole, mayMoveUnits, padFor, type SeatDay, type SeatWorldTables, type SeatRuleReader, type SeatSessionLike } from './gameday-seat.ts';
export { LOCKER_ROOM_KEY, CRISIS_CATALOGUE, lockerRoomState, lockerRoomView, lockerRoomWeek, queueTalks, roomGameMods, halftimeTalk, crisisOptions, takeCrisisAct, applyOrders, userPowers, changeCaptains, captainsView, rosterStandings, type CaptainChange, type CaptainsView, CRISIS_ACTS, teamDisciplineNow, disciplineModelOf, type DisciplineModel, type RoomGameMods, giveTalks, talkMoraleNow, credibility, type QueuedTalks, type TalkRecord, type LockerRoomState, type LockerRoomView, type LockerWeek } from './locker-room.ts';
export { electCaptains, standings as playerStandings, rosterTies, SLOT_OF_POSITION, type CaptainsRecord, type PlayerStanding } from './captains.ts';
export { PLAYER_TALKS_KEY, CAREER_PROMISE_TYPES, USAGE_PROMISE_TYPES, PROMISE_LEVEL, PROMISE_POSITIONS, promiseMeasure, promiseAllowed, playerTalksState, playerTalksWeek, talkTo, answerDemotion, meetingInputs, userSeat, roleOf, type PlayerTalksState, type TalkLog, type TalkRequest, type TalkOutcome, type TalksWeek, type PromiseContext } from './player-talks.ts';
export { ROSTER_MEETING_KEY, rosterMeetingState, attendsRosterMeeting, raiseInRosterMeeting, raisedSince, type RaisedPlayer, type RosterMeetingState } from './roster-meeting.ts';
export { campPlanView, campRuleSet, keptCampBreaches, type CampPlanView, type CampLevel } from './camp.ts';
export { resolveCutdown, defaultKeep, STREAM_CUTDOWN_VOICE, type CutdownRequest, type CutdownOrders, type CutdownInput, type CutdownVoice, type CutdownOutcome, type CutdownOutcomeReason, type CutdownResult } from './cutdown.ts';
export { roomText, talkablePlayers, careerMeeting, promiseStart, promiseWords, SNAP_PCT_STEP, talkRequestOf, talkOutcomeText, demotionRows, DEMOTION_CHOICES, roomPanels, runRoomCommand, refusalText, type TalkablePlayer, type DemotionRow, type RoomPanels, type RoomCommand, type PromiseStart, type PromiseSize } from './room-screens.ts';
export { PARTICIPATION_KEY, sideParticipation, participationOf, fileParticipation, playerGamesSince, positionShare, slotOfRole, type ParticipantRow, type SideParticipation, type ParticipationGame, type ParticipationStore, type PlayerGame } from './participation.ts';
export { SEAT_RECORDS_KEY, seatRecordsOf, appendSeatGame, seatRecordsFor, seatSeasonLine, seatCareerReport, type SeatRecordStore, type StoredSeatGame } from './seat-records.ts';
