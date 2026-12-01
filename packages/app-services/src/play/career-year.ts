// The career year (H1, C4, X12.1; playtest finding offseason.no_real_world): one live world that keeps
// running after the new-game history, with the user's season played through the season session. Each week
// the season session plays its step (the seat's game on the console or delegated), then the world runs its
// weekly pass. When the season is over the world runs its season point: development and aging, the Hall of
// Fame, the yearly cohorts, leaving and death; the `moves` slot runs the draft, free agency and the
// off-screen recruiting week (T4) through the year. The next season then starts from the same world.
//
// One league, not two: the seat's competition is taken out of the world's schedule and the games the
// season session played are written into the world's results instead (`results`, read by the season
// summary, the draft order and the record book). Every other competition plays through the world's own
// schedule and the real game. Team ids differ between the two (the season session numbers the content
// teams, the world its generated teams); both carry the content key, which joins them.
//
// Decisions (DECISIONS.md CY-01 to CY-05, CY-17, CY-18): pass and run play counts of the injected games are 0 (the
// season session keeps box scores, not play kinds); the season seed is derived from the world seed and the
// year. Job security (E4, CY-17/CY-18): the coaching market can fire him or hire him away. While he holds no
// job on the seat team its games are the staff's (delegated) and he calls none; at the next season the seat
// follows the team where he holds his highest chair, or stays where it was when he holds none (a year out).
import type { PersonRecord, SimTeam } from '@gm/schema';
import { deriveSeed, seedToHex } from '@gm/engine-core';
import { contracts, loop, season as seasons, turnover } from '@gm/world';
import { calendar } from '@gm/league';
import type { crisis, gameday } from '@gm/career';
import { recordGameJudgments } from '../relationships/index.ts';
import { seatStaffIdsOf } from './gameday-seat.ts';
import { appendGameLog } from './decision-store.ts';
import { openSeasonReview, ownerRelationship, ownerWeek } from './owner-office.ts';
import { bindSystems, type BoundSystems } from '../newgame/binding.ts';
import { coachStateOf, ensureCoachState } from '../read-models/career/coach-state.ts';
import { worldLogInput } from '../newgame/event-types.ts';
import type { AppWorldContent } from '../newgame/content.ts';
import { SeasonPlay, contentKeyOfWorldTeam, type SeasonPlaySave } from './season-session.ts';
import type { WeekPool, WeekProgress, WorldGameJob } from './other-games.ts';
import { roster } from '@gm/league';
import { clubsOf, leagueRostersFromWorld, listsFromSavedState, rosterRulesSourced, writeBackRosters, type WorldRosters } from './league-rosters.ts';
import { ruleSetOf } from './team-cap.ts';
import { decodePlain, decodePlainInPlace, encodePlain } from './plain.ts';
import { catalogueEntry, engineOf, type CatalogueGame } from './film-catalogue.ts';
import { opponentTagsOf, runStaffWorkWeek, staffWorkState, type StaffWeekContext, type UserWeek } from './staff-work-desk.ts';
import { PracticeDesk, practiceRules, type PracticeDeskSave, type PracticeRecord } from './practice-desk.ts';
import { RecruitingDesk, type RecruitingDeskSave } from './recruiting-desk.ts';
import { ScoutingDesk, type ScoutingDeskSave } from './scouting-desk.ts';
import { giveTalks, lockerRoomView, roomGameMods, disciplineModelOf, halftimeTalk, crisisOptions, takeCrisisAct, lockerRoomWeek, queueTalks, captainsView, changeCaptains, type CaptainChange, type CaptainsView, type LockerRoomView, type LockerWeek, type QueuedTalks, rosterStandings } from './locker-room.ts';
import { fileParticipation } from './participation.ts';
import { talkTo, playerTalksWeek, answerDemotion, meetingInputs, playerTalksState, userSeat, type PromiseContext, type TalkRequest, type TalkOutcome, type TalksWeek } from './player-talks.ts';
import { attendsRosterMeeting, raiseInRosterMeeting, rosterMeetingState, type RaisedPlayer } from './roster-meeting.ts';
import { buildMeeting, type MeetingView } from '../read-models/meeting/model.ts';
import type { bosses as careerBosses, players as careerPlayers } from '@gm/career';
import { CutdownDesk, type CutdownDeskSave } from './cutdown-desk.ts';
import { OffseasonDesk, type OffseasonDeskSave } from './offseason-desk.ts';
import { openCircuit, type CircuitContext } from './draft-circuit.ts';

export interface CareerYearOptions {
  /** The world after the history run (newgame `startCareer`). It is kept and changed in place. */
  readonly world: loop.LiveWorld;
  /** The season content (the same the season session reads). */
  readonly content: seasons.LeagueContent;
  /** World team id of the user's team. */
  readonly seatTeamId: number;
  /** The game port for the world's own games. Default: the real game (`season.historyGamePort`). */
  readonly games?: loop.GamePort;
  /** World content binding (tests pass a trimmed one). Default: the app's content. */
  readonly worldContent?: AppWorldContent;
  /** Play resolver of the seat's season games. Default: the season session's (the tick engine); tests pass `reference`. */
  readonly resolver?: seasons.RealResolver;
  /**
   * A season saved before the career year was (the season-only career save): the first season goes on from it
   * instead of starting fresh. Its played games go into the world's results on the next pass.
   */
  readonly restoreSeason?: SeasonPlaySave;
}

/** Where the user's job hunt stands (`CareerYear.huntState`). */
export interface JobHuntState {
  readonly hired: boolean;
  /** The team the season is built for: his provisional seat until hired, then his team. */
  readonly seatTeamId: number;
  /** Chairs held for him to apply for. */
  readonly held: number;
  /** Applications the panels have not finished with. */
  readonly live: number;
  readonly offered: boolean;
  /** Every application he has made, finished ones too. */
  readonly tried: number;
  /** No game played yet: a job taken now moves the season to that team. */
  readonly canMoveSeat: boolean;
}

const HUNT_LIVE: ReadonlySet<turnover.ApplicationStage> = new Set(['applied', 'interview', 'submitted', 'offered', 'accepted']);

export interface CareerYearSave {
  readonly version: 1;
  readonly seatTeamId: number;
  /** The packed world (loop.packWorld), maps and sets encoded as plain JSON. */
  readonly world: unknown;
  readonly season: SeasonPlaySave;
  /** Game ids of the season session already written into the world's results. */
  readonly injected: readonly number[];
  /** The week's practice plans and the practice history (absent in saves from before the desks). */
  readonly practice?: PracticeDeskSave;
  /** The staff's belief store about the team's own players. */
  readonly scouting?: ScoutingDeskSave;
  /** The user's queued recruiting acts and their record (college careers). */
  readonly recruiting?: RecruitingDeskSave;
  /** The user's draft board and signing list for the coming offseason moves (absent in older saves). */
  readonly offseason?: OffseasonDeskSave;
  /** The league's roster engine state (G-15) for the seat's competition, once built (absent in older saves). */
  readonly rosters?: roster.LeagueRosters;
  /**
   * Who called for each world team when the season began (world turnover `callersOf`): every team's games use its
   * callers' own books all season (F14.1.1). Absent in saves from before coach books: those seasons use the starter book.
   */
  readonly bookCallers?: readonly turnover.TeamCallers[];
  /** The user's cutdown requests on his club and the last cut's report (absent in saves from before the desk). */
  readonly cutdown?: CutdownDeskSave;
}

/** What the office shows for the year: where the world and the season stand. */
export interface CareerYearView {
  readonly seasonYear: number;
  readonly worldWeek: number;
  readonly worldWeeks: number;
  readonly seasonStage: seasons.SeasonStage;
  readonly seatTeamId: number;
  readonly seasons: number;
  readonly people: number;
  readonly worldHash: string;
}

/** The level of the seat team's competition, and its rule set (newgame RULE_SET_OF_LEVEL). */
const RULE_SET: Readonly<Record<string, string>> = { pro: 'pro_2026', college: 'college_2026' };

function competitionOf(world: loop.LiveWorld, teamId: number): number {
  const comp = world.competitions.find((c) => c.teamIds.includes(teamId));
  if (!comp) throw new Error(`career year: team ${teamId} is in no competition`);
  return comp.id;
}

/** Season seed of a year: derived from the world seed only, so a replayed world plays the same season. */
export function seasonSeedHex(world: loop.LiveWorld, year: number): string {
  return seedToHex(deriveSeed(world.seed, 'career.season', [year]));
}

export class CareerYear {
  readonly world: loop.LiveWorld;
  /** The team the season session plays: the user's team (CY-18: it follows his job at a new season). */
  seatTeamId: number;
  seatCompetitionId: number;
  season: SeasonPlay;
  private readonly content: seasons.LeagueContent;
  private readonly resolver: seasons.RealResolver | undefined;
  private readonly bound: BoundSystems;
  private readonly injected = new Set<number>();
  /** Season-session team id to world team id, for the seat's competition. Rebuilt with each season. */
  private teamMap = new Map<number, number>();
  /** The week's practices of the seat team (H3). */
  practice: PracticeDesk;
  /** The staff's observations of its own players (D6). */
  scouting: ScoutingDesk = new ScoutingDesk();
  /** The user's own recruiting acts (T4, college careers). */
  recruiting: RecruitingDesk = new RecruitingDesk();
  /** The user's cutdown requests on his club (M6.4). */
  cutdown: CutdownDesk = new CutdownDesk();
  /** The user's draft board and signing list (C7, C8), read by the world's front office for the seat club. */
  offseason: OffseasonDesk = new OffseasonDesk();
  /** The user's person id (the app sets it from the career); null reads as the seat's head coach (`userHeadsClub`). */
  userPersonId: number | null = null;
  /** The seat competition's roster engine state (G-15), built from the world on first use and each new league year. */
  private rosterState: roster.LeagueRosters | null = null;
  /** Practices and seat games folded into the scouting desk by the last pass. */
  private lastTalks: TalksWeek | null = null;
  private lastPass: { practices: readonly PracticeRecord[]; gamesSeen: number; locker: LockerWeek | null } = { practices: [], gamesSeen: 0, locker: null };
  /** The user's staff week graded at the last pass (S3.1.1), or null when he holds no seat with duties. */
  lastStaffWeek: UserWeek | null = null;

  private constructor(o: CareerYearOptions, season: SeasonPlay | null) {
    this.world = o.world;
    this.content = o.content;
    this.resolver = o.resolver;
    this.seatTeamId = o.seatTeamId;
    this.seatCompetitionId = competitionOf(o.world, o.seatTeamId);
    this.practice = new PracticeDesk(() => this.level, () => this.practiceRules());
    this.bound = bindSystems(o.world, {
      games: this.gamePort(o.games),
      recruiting: true,
      livingWorld: true,
      // E4.2.2 monthly relationship term: the boss's L1.1.1 record of the coach (owner meetings, L5.1.2).
      relationship: ownerRelationship,
      // Bosses review each assistant's graded staff work at the offseason (S4.3.2, S4.5.1; CY-21).
      workRecord: (w, personId) => staffWorkState(w).record[String(personId)] ?? null,
      // A college career's own program recruits through the user's desk, not as an AI program.
      recruitingUser: (w) => (turnover.levelOfTeam(w, this.seatTeamId) === 'college' && this.onSeatStaff() ? this.recruiting.binding(this.seatTeamId) : undefined),
      // His cutdown requests on his own club, laid over the general manager's board (M6.4, L5.2.1).
      cutdownUser: (w) => this.cutdown.binding(w, this.seatTeamId, this.onSeatStaff()),
      rosterUser: (w) => this.offseason.boards(w, this.seatTeamId, this.userPersonId),
      ...(o.worldContent ? { content: o.worldContent } : {}),
      // The seat's competition is played by the season session; its games are written in, not scheduled.
      // The base schedule reads a view of the world without it (its brackets read results it never scheduled).
      schedule: (base) => {
        const without = (w: loop.LiveWorld): loop.LiveWorld => ({ ...w, competitions: w.competitions.filter((c) => c.id !== this.seatCompetitionId) });
        return {
          weeksInSeason: (w) => base.weeksInSeason(without(w)),
          gamesOn: (w, week) => base.gamesOn(without(w), week),
        };
      },
    });
    this.season = season ?? (o.restoreSeason ? SeasonPlay.restore(o.content, o.restoreSeason) : this.newSeason());
    this.hook();
    this.bindRoom();
    this.mapTeams();
    if (!season) this.bindBooks();
  }

  /** Every step of the season, however it is driven (the app's worker pool included), runs the world's pass. */
  private hook(): void {
    this.season.onStep = () => this.worldPass();
    this.season.onPrepare = async (pool, onProgress) => { await this.playWorldWeekIn(pool, onProgress); };
  }

  /**
   * Games of the coming world week already played in a worker pool, by `season:gameId:seed`. Only the default
   * port (the real game) is played ahead: a test's own port plays in place.
   */
  private readonly ahead = new Map<string, { readonly played: loop.GamePlayed; readonly sig: string }>();
  /**
   * The world's own games field each club's people and report their injuries (D11), like the seat's games
   * (world/season/gameday). One feed for the games step and for games played ahead, so both build the same teams.
   */
  private readonly worldTeams = seasons.gameday.worldTeamsOf();
  private canPlayAhead = false;
  /** World games played since the last `takeFilm`, for the save's film catalogue (film-catalogue.ts). */
  private filmLog: CatalogueGame[] = [];

  /**
   * The games played since the last call, as film catalogue entries (the host writes them to the save's shelf): the
   * world's games and the seat's league, which the season session plays (the user's own games among them).
   */
  takeFilm(): CatalogueGame[] {
    const out = this.filmLog;
    this.filmLog = [];
    for (const g of this.season.takeFilmGames()) {
      const home = this.worldTeamOf(g.fixture.home), away = this.worldTeamOf(g.fixture.away);
      if (home === null || away === null) continue; // not a world club: the world keeps no result for it either (inject)
      out.push({
        gameId: g.fixture.gameId, seasonYear: g.season, week: g.fixture.week, ruleSetId: g.ruleSetId, resolverId: g.resolverId, engine: engineOf(g.resolverId),
        seedHex: g.seedHex, teamIds: [home, away], score: g.score, ...(g.teams ? { teams: g.teams } : {}),
        league: { fixture: g.fixture, ...(g.books ? { books: g.books } : {}) }, ...(g.seat ? { seat: g.seat } : {}),
      });
    }
    return out;
  }

  private gamePort(own: loop.GamePort | undefined): loop.GamePort {
    if (own) return own;
    this.canPlayAhead = true;
    const real = seasons.historyGamePort({ teamsOf: this.worldTeams });
    return (req) => {
      const key = `${req.seasonYear}:${req.game.gameId}:${req.seedHex}`;
      const hit = this.ahead.get(key);
      this.ahead.delete(key);
      const teams = this.worldTeams(req);
      // A game played ahead stands only if the clubs would field the same men now (a step before the games step
      // may have moved someone); otherwise it is played again in place.
      const played = hit && hit.sig === teamSig(teams) ? hit.played : real(req);
      // The save's film catalogue keeps the game's input to replay it into film (film-catalogue.ts).
      this.filmLog.push(catalogueEntry(req, played, seasons.DEFAULT_REAL_RESOLVER, teams, teams ? seasons.gameday.homeSurfaceOf(req.world, req.game.homeTeamId) : null));
      return played;
    };
  }

  /**
   * Plays the world's games of its coming week in `pool` (the app's Web Workers), so the world pass that follows
   * only stores them: the same engine, rule set, game id and seed the games step would use (loop gamesStepBatch),
   * so the world is the same whether a game was played ahead or in place. A no-op without a world pool.
   */
  async playWorldWeekIn(pool: WeekPool, onProgress?: (p: WeekProgress) => void): Promise<number> {
    if (!this.canPlayAhead || !pool.runWorld) return 0;
    const w = this.world;
    if (w.week >= this.schedule.weeksInSeason(w)) return 0;
    const jobs: WorldGameJob[] = [];
    const keys: string[] = [];
    const sigs: string[] = [];
    for (const g of [...this.schedule.gamesOn(w, w.week)].sort((a, b) => a.gameId - b.gameId)) {
      const comp = w.competitions.find((c) => c.id === g.competitionId);
      if (!comp) continue;
      const seedHex = seedToHex(deriveSeed(w.seed, 'game', [w.date.seasonYear, g.gameId]));
      const key = `${w.date.seasonYear}:${g.gameId}:${seedHex}`;
      if (this.ahead.has(key)) continue;
      const teams = this.worldTeams({ game: g, seasonYear: w.date.seasonYear, week: w.week, seedHex, ruleSetId: comp.ruleSetId, tier: 1, world: w } as loop.GameRequest);
      const surfaceType = teams ? seasons.gameday.homeSurfaceOf(w, g.homeTeamId) : null;
      jobs.push({ ruleSetId: comp.ruleSetId, gameId: g.gameId, seedHex, ...(teams ? { teams, teamIds: [g.homeTeamId, g.awayTeamId] as const, ...(surfaceType ? { surfaceType } : {}) } : {}) });
      keys.push(key);
      sigs.push(teamSig(teams));
    }
    const played = await pool.runWorld(jobs, onProgress);
    played.forEach((p, i) => this.ahead.set(keys[i]!, { played: p, sig: sigs[i]! }));
    return played.length;
  }

  /**
   * Whether the user holds a job on the seat team (E4, CY-17). False after a firing or a move to another
   * team; the seat's games are then the staff's and the console calls none of them.
   */
  onSeatStaff(): boolean {
    const u = this.world.userPersonId;
    if (u === null) return true; // a career world always has him; a bare test world plays as before
    for (const j of this.world.jobs.values()) if (j.holderPersonId === u && j.teamId === this.seatTeamId) return true;
    return false;
  }

  /** Whether the console may call the seat's games: only while he works for the seat team. */
  get canCallGames(): boolean { return this.onSeatStaff(); }

  /** The team of his highest chair (head coach first, then rung), or null with no job. */
  private jobTeam(): number | null {
    const u = this.world.userPersonId;
    if (u === null) return null;
    let best: { teamId: number; rung: number; id: number } | null = null;
    for (const j of this.world.jobs.values()) {
      if (j.holderPersonId !== u) continue;
      const rung = j.positionId === 'pos:head_coach' ? Number.MAX_SAFE_INTEGER : j.rung;
      if (!best || rung > best.rung || (rung === best.rung && j.id < best.id)) best = { teamId: j.teamId, rung, id: j.id };
    }
    return best?.teamId ?? null;
  }

  /**
   * CY-18: at a new season the seat moves to the team where he now works. A team the season content has no
   * row for (no season-session league) keeps the old seat, delegated.
   */
  private followJob(): void {
    const to = this.jobTeam();
    if (to === null || to === this.seatTeamId) return;
    // A team with no season he can play keeps the old seat, delegated (the job market offers none, turnover seatableTeam).
    if (!turnover.seatableTeam(this.world, to)) return;
    try { contentKeyOfWorldTeam(this.content, this.world, to); } catch { return; }
    this.seatTeamId = to;
    this.seatCompetitionId = competitionOf(this.world, to);
    this.scouting = new ScoutingDesk(); // the staff's eye on a new roster starts empty (D6)
  }

  /** No weekly pass has run this season: a first job can still move the seat before a game is played (S2). */
  private notStarted(): boolean { return this.world.week === 0 && this.injected.size === 0; }

  /** Where his job hunt stands (S2, S6): the chairs held for him, his live applications, and whether he is hired. */
  huntState(): JobHuntState {
    const jobs = turnover.userJobsOf(this.world);
    const live = jobs.applications.filter((a) => HUNT_LIVE.has(a.stage));
    return {
      hired: this.jobTeam() !== null, seatTeamId: this.seatTeamId, held: jobs.held.length, live: live.length,
      offered: live.some((a) => a.stage === 'offered'), tried: jobs.applications.length, canMoveSeat: this.notStarted(),
    };
  }

  /**
   * One turn of the hiring winter while he holds no job (S2, S6; Marlon 2026-11-29: hired on real fit). The panels
   * answer his applications (world turnover `runJobHuntPass`). When every chair held for him has been tried and none
   * is left, the next chairs up the first-job list open (`openFirstJobs` with the ones he tried left out). Once he
   * holds a job and the season has not started, the seat moves to that team and the season is rebuilt there.
   */
  jobHuntPass(): JobHuntState & { readonly seatMoved: boolean; readonly reopened: number } {
    let reopened = 0;
    if (this.jobTeam() === null && this.world.userPersonId !== null) {
      turnover.runJobHuntPass(this.world, this.bound.binding);
      const st = this.huntState();
      if (st.held === 0 && st.live === 0 && !st.hired) {
        const tried = new Set(turnover.userJobsOf(this.world).applications.map((a) => a.seatId));
        reopened = turnover.openFirstJobs(this.world, turnover.FIRST_JOB_MIN_CHAIRS, tried).length;
      }
    }
    const seatMoved = this.takeFirstSeat();
    return { ...this.huntState(), seatMoved, reopened };
  }

  /** Before the first pass of a season: the seat follows the job he now holds, and the season is built at that team. */
  private takeFirstSeat(): boolean {
    if (!this.notStarted()) return false;
    const before = this.seatTeamId;
    this.followJob();
    if (this.seatTeamId === before) return false;
    this.season = this.newSeason();
    this.hook();
    this.mapTeams();
    this.bindBooks();
    return true;
  }

  /** The career's first year, on the world the new game built. */
  static start(o: CareerYearOptions): CareerYear { return new CareerYear(o, null); }

  /**
   * A saved career year. The world comes back with the same world hash it was saved with. `owned`: the save was just
   * parsed and nothing else holds it, so its world's objects are reused instead of copied (a save being opened).
   */
  static restore(o: Omit<CareerYearOptions, 'world' | 'seatTeamId'>, save: CareerYearSave, owned: boolean | 'decoded' = false, people?: Map<number, PersonRecord>): CareerYear {
    if (save.version !== 1) throw new Error(`career year: save version ${String(save.version)} is not supported`);
    // 'decoded': the save reader restored the maps and sets already (career-save.ts).
    const packed = (owned === 'decoded' ? save.world : owned ? decodePlainInPlace(save.world) : decodePlain(save.world)) as loop.PackedWorld;
    // People read by the save reader (career-save.ts) arrive as their own table.
    const world = loop.unpackWorld(people ? { ...packed, people } : packed, worldLogInput());
    const y = new CareerYear({ ...o, world, seatTeamId: save.seatTeamId }, SeasonPlay.restore(o.content, save.season));
    for (const id of save.injected) y.injected.add(id);
    const s = save.practice;
    if (s) y.practice = PracticeDesk.restore(() => y.level, () => y.practiceRules(), s);
    if (save.scouting) y.scouting = ScoutingDesk.restore(save.scouting);
    if (save.recruiting) y.recruiting = RecruitingDesk.restore(save.recruiting);
    if (save.offseason) y.offseason = OffseasonDesk.restore(save.offseason);
    if (save.rosters) y.rosterState = save.rosters;
    if (save.bookCallers) y.bindBooks(save.bookCallers);
    if (save.cutdown) y.cutdown = CutdownDesk.restore(save.cutdown);
    return y;
  }

  get level(): 'pro' | 'college' { return turnover.levelOfTeam(this.world, this.seatTeamId) as 'pro' | 'college'; }
  get ruleSetId(): string { return RULE_SET[this.level] ?? 'pro_2026'; }
  get systems(): loop.WorldSystems { return this.bound.systems; }
  get schedule(): loop.SchedulePort { return this.bound.schedule; }
  /** Practice rule lookup at the seat's level (league rules, week and practice key rows). */
  practiceRules(): (key: string) => number | undefined { return practiceRules((k) => this.bound.binding.rule(this.level, k), this.level); }
  /** What the last weekly pass fed the staff's eye: practices run and seat games seen. */
  /** The promises judged and demotion prompts raised by the last weekly pass (L1.3.1, L1.2.3). */
  get lastTalksWeek(): TalksWeek | null { return this.lastTalks; }
  get lastWeek(): { readonly practices: readonly PracticeRecord[]; readonly gamesSeen: number; readonly locker: LockerWeek | null } { return this.lastPass; }
  /** Queue the pregame theme and postgame tone for the next seat game (I1.6.1, I10.2.1). */
  queueTalks(q: Partial<QueuedTalks>): QueuedTalks { return queueTalks(this.world, q); }
  /** The talks given, open crises and their history on the user's team. */
  lockerRoom(): LockerRoomView { return lockerRoomView(this.world, this.seatTeamId); }
  /** This season's captains, elected by the players at the first pass of the season (L2.2.1). */
  captains(): CaptainsView { return captainsView(this.world, this.seatTeamId); }
  /** Appoint captains or veto one, once a season, at the bible's trust cost (L2.2.1). */
  changeCaptains(change: CaptainChange): CaptainsView { changeCaptains(this.world, this.seatTeamId, change); return this.captains(); }

  /**
   * The room reaches the seat's games (L3.4.1, I1.6.1): the team discipline multipliers and the queued pregame talk
   * are read when each seat game is built, for the user's team only. Every other team plays neutral.
   */
  private bindRoom(): void {
    this.season.seatMods = (g) => roomGameMods(this.world, this.seatTeamId, disciplineModelOf(this.level), g.postseason, this.seatOpponent(g.gameId));
  }

  /** The seat game's opponent when the game is the seat's next one, else null (read for the C3 rival stakes). */
  private seatOpponent(gameId: number): number | null {
    const g = this.season.nextSeatGame();
    return g && g.context.fixture.gameId === gameId ? g.opponentId : null;
  }

  private newSeason(): SeasonPlay {
    const year = this.world.date.seasonYear;
    return SeasonPlay.fromWorld(this.content, this.world, { ruleSetId: this.ruleSetId, seasonYear: year, seedHex: seasonSeedHex(this.world, year), seatTeamId: this.seatTeamId, ...(this.resolver ? { resolver: this.resolver } : {}) });
  }

  private mapTeams(): void {
    // Every world team, not only the seat's competition: a college season has guests from lower levels
    // (playtest results.not_carried), and their games with the seat's league are results too.
    const comp = this.world.competitions.find((c) => c.id === this.seatCompetitionId)!;
    const inSeat = new Set(comp.teamIds);
    const ids = [...comp.teamIds, ...this.world.teams.map((t) => t.id).filter((id) => !inSeat.has(id))];
    const byKey = new Map<string, number>();
    for (const id of ids) {
      let key: string;
      try { key = contentKeyOfWorldTeam(this.content, this.world, id); } catch { continue; /* a team with no content row plays no season-session game */ }
      if (!byKey.has(key)) byKey.set(key, id);
    }
    this.teamMap = new Map();
    for (const t of this.season.built.spec.teams) {
      const w = byKey.get(this.season.keyOf(t.id));
      if (w !== undefined) this.teamMap.set(t.id, w);
    }    // The seat's games field the world's own people from here on (draft, signings, development and injuries reach them).
    this.season.useWorldRosters(this.world, (id) => this.worldTeamOf(id));
    // The seat's game-day staff are the club's own coaches (read at each kickoff: hires and firings reach the next game).
    this.season.seatStaffIds = () => seatStaffIdsOf(this.world, this.seatTeamId, this.world.userPersonId);
  }

  /** The roster rules of the seat's level, from the league rules file the season is built on (C5). */
  rosterRuleSet(): ReturnType<typeof ruleSetOf> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = this.content as any;
    const file = this.level === 'pro' ? c.proLeagueRules : c.collegeLeagueRules;
    return ruleSetOf(file?.values ?? [], this.level);
  }

  /**
   * The seat competition's roster state (G-15): built from the world's rosters the first time it is asked for in a
   * league year, then kept and saved; the roster moves screen reads it and files moves through `fileRosterMove`.
   */
  leagueRosters(): WorldRosters {
    this.adoptSavedRosterLists();
    const rs = this.rosterRuleSet();
    if (this.rosterState && this.rosterState.seasonYear === this.world.date.seasonYear) return { state: this.rosterState, ...rosterRulesSourced(rs), over: [] };
    const built = leagueRostersFromWorld(this.world, this.seatCompetitionId, rs);
    this.rosterState = built.state;
    return built;
  }

  /**
   * A save written before the world kept roster lists (LR-01) holds every practice squad and reserve player on the
   * world's one list; the year's saved roster state still knows each one's list. Writes those lists into the world
   * once. Run after the load's world hash check (it changes the world), and before any roster screen reads it.
   */
  adoptSavedRosterLists(): void {
    if (this.rosterState && this.rosterState.seasonYear === this.world.date.seasonYear) listsFromSavedState(this.world, this.rosterState);
  }

  /**
   * Files a roster move (C5.7.1) through the roster engine. Accepted, the clubs it touched are written back into the
   * world's rosters (LR-01), so the world's games and the season point see the move. Refused, nothing changes.
   */
  fileRosterMove(tx: roster.Transaction): roster.TxResult {
    const { state, rules } = this.leagueRosters();
    const r = roster.applyTransaction(state, tx, rules);
    if (!r.ok) return r;
    this.rosterState = r.state;
    writeBackRosters(this.world, r.state, clubsOf(tx));
    return r;
  }

  /** The draft circuit's view of this career year (draft-circuit.ts): the live world, the moves binding and the seat club. */
  circuitContext(): CircuitContext { return { world: this.world, binding: this.bound.binding, teamId: this.seatTeamId }; }

  /** The turnover binding the world's moves step runs with (the draft room reads the coming draft through it). */
  get turnoverBinding(): turnover.TurnoverBinding { return this.bound.binding; }

  /** The contracts binding (C6, C8.3.1): the free agent market prices asks and cap room through it. */
  get contractsBinding(): contracts.ContractsBinding { return this.bound.contracts; }

  /**
   * The offseason window (audit item 7): the world stands at week 0 of a new season with its moves step (free
   * agency, the draft, the cutdown) not yet run, and the seat's season has not stepped. The draft room and free
   * agency screens take the user's lists now; the first step runs the moves with them.
   */
  get offseasonOpen(): boolean {
    return this.level === 'pro' && this.world.week === 0 && this.world.seasons.length > 0 && this.season.state.games.length === 0
      && turnover.draftPreview(this.world, this.bound.binding, 'pro') !== null;
  }

  /**
   * The camp stop (world loop/preseason.ts): the offseason moves have run, and every pro club carries up to the
   * 90-man offseason limit through camp and the preseason until the cut, which the season's first step makes
   * before the week's games.
   */
  get campOpen(): boolean {
    return this.world.week === 0 && loop.campStage(this.world) === 'camp';
  }

  /**
   * Closes the offseason window: runs the year's offseason moves (coaching changes, free agency, the draft and
   * undrafted signings, the user's lists among them) and opens camp. Returns false when the window is not open.
   * Without it the season's first step runs the moves and the cut together, as before.
   */
  openCamp(): boolean {
    if (!this.offseasonOpen) return false;
    const opened = loop.openCamp(this.world, this.systems);
    if (opened) this.rosterState = null; // the moves rewrote the rosters: the league's roster state is read again
    return opened;
  }

  /** Who called for each world team at the season's start (saved, so the season's games replay the same). */
  private bookCallers: readonly turnover.TeamCallers[] | null = null;

  /**
   * Every team of the season calls from its own staff's book (F14.1.1, K2.1.2; world turnover/books.ts): its
   * offensive caller's book on offense, its defensive caller's on defense, both in the head coach's system. The
   * callers are read once when the season begins (or come back from the save) and kept for the season.
   */
  private bindBooks(saved?: readonly turnover.TeamCallers[]): void {
    const worldIds = [...new Set(this.teamMap.values())].sort((a, b) => a - b);
    const callers = saved ?? worldIds.map((id) => turnover.callersOf(this.world, id));
    this.bookCallers = callers;
    const byWorld = new Map(callers.map((c) => [c.teamId, c] as const));
    const books = new Map<number, ReturnType<typeof turnover.teamBookOf>>();
    for (const [seasonId, worldId] of this.teamMap) {
      const c = byWorld.get(worldId);
      books.set(seasonId, c ? turnover.teamBookOf(this.world, c) : null);
    }
    this.season.setBooks((seasonTeamId) => books.get(seasonTeamId) ?? null);
  }

  /** World team id of a season-session team, or null when the world has no such team. */
  worldTeamOf(seasonTeamId: number): number | null { return this.teamMap.get(seasonTeamId) ?? null; }

  /**
   * Writes the season session's played games into the world's results, once each. The title game is the
   * last postseason game once the season is final, when its winner is the champion.
   */
  private inject(): number[] {
    const games = this.season.state.games;
    const final = this.season.state.stage === 'final';
    const champion = this.season.state.champion;
    const last = games.at(-1);
    const seat: number[] = [];
    for (const g of games) {
      if (this.injected.has(g.fixture.gameId)) continue;
      if (g === last && !final && g.fixture.phase === 'postseason') continue; // may yet be the title game
      const home = this.worldTeamOf(g.fixture.home), away = this.worldTeamOf(g.fixture.away);
      this.injected.add(g.fixture.gameId);
      if (home === null || away === null) continue;
      const [hp, ap] = g.outcome.points;
      const winner = hp > ap ? g.fixture.home : ap > hp ? g.fixture.away : null;
      const title = final && g === last && g.fixture.phase === 'postseason' && winner !== null && winner === champion;
      this.world.results.push({
        gameId: g.fixture.gameId, competitionId: this.seatCompetitionId, seasonYear: this.world.date.seasonYear, week: this.world.week,
        homeTeamId: home, awayTeamId: away, homePoints: hp, awayPoints: ap, passPlays: 0, runPlays: 0,
        kind: g.fixture.phase === 'postseason' ? 'postseason' : 'regular', title,
      });
      if (home === this.seatTeamId || away === this.seatTeamId) seat.push(g.fixture.gameId);
    }
    this.reportInjuries();
    return seat;
  }

  /**
   * The season session's injuries of world people go to the world's health step (D11) as this week's game reports,
   * ahead of the scheduled games' (the games step adds its own to the same week's list).
   */
  private reportInjuries(): void {
    const taken = this.season.takeInjuries();
    const inj = taken.injuries.filter((i) => i.teamId >= 0 && this.world.people.has(i.personId));
    if (taken.games === 0) return;
    const key = loop.GAME_INJURIES_KEY;
    const w = this.world;
    // A report from a week the world has moved past (or one its health step never saw) is kept, not overwritten.
    loop.stashLateInjuries(w);
    const prev = w.systemState.get(key) as loop.WeekInjuries | undefined;
    const same = prev && prev.seasonYear === w.date.seasonYear && prev.week === w.week ? prev : null;
    // Game ids of the season session are its own numbering; the health step reads only person, team and the injury.
    const rows = inj.map((i) => ({ ...i, gameId: -1 }));
    w.systemState.set(key, { seasonYear: w.date.seasonYear, week: w.week, reportedGames: (same?.reportedGames ?? 0) + taken.games, injuries: [...(same?.injuries ?? []), ...rows] } satisfies loop.WeekInjuries);
  }

  private over(): boolean { return this.season.stage === 'final'; }

  /**
   * Head-coach-nuance game wiring job B: each seat game finished this step gets its decision record (fourth downs with
   * truth views), and every person on his side who saw it judges his calls into their relationship record (L1.1.1).
   * The per-game log goes into the save under `career.decisionLog` (decision-store.ts).
   */
  private recordJudgments(): void {
    const date = this.world.date;
    for (const g of this.season.takeGameRecords()) {
      const r = g.build({ worldDate: calendar.iso(calendar.fromWorldDate(date)), rung: 'head_coach', teamId: this.seatTeamId, segment: { gameVersion: 'career', seed: seedToHex(this.world.seed), settings: null } });
      recordGameJudgments(this.world, { gameId: g.gameId, coachId: g.coachId, season: date.seasonYear, date, calls: r.calls, witnesses: g.witnesses });
      appendGameLog(this.world, g.gameId, date.seasonYear, r.log);
    }
  }

  /** The staff work week's view of this career year: the season's film and fixtures, and the team id join. */
  staffWorkContext(): StaffWeekContext {
    const sp = this.season;
    const spec = sp.built.spec;
    return {
      world: this.world, level: this.level, worldTeamOf: (id) => this.worldTeamOf(id),
      season: { film: sp.film, season: spec.season, week: sp.state.week, over: this.over(), teams: spec.teams.map((t) => t.id), fixtures: spec.fixtures },
    };
  }

  /**
   * The user's handed-in breakdown of the coming opponent, by play ref, for the seat's week loop (`userTags`): the
   * staff's opponent study uses his tags as he entered them (S3.3.1 rule 4).
   */
  opponentTagsOf(opponentSeasonId: number): ReturnType<typeof opponentTagsOf> {
    return opponentTagsOf(this.staffWorkContext(), opponentSeasonId);
  }

  /** The world's weekly pass, after the season session's step, while the world's season has weeks left. */
  private worldPass(): void {
    // The week's practice (the user's plans or the staff week), then the staff's eye on it and on the seat's game.
    const practices = this.practice.runWeek(this.world, this.seatTeamId);
    practices.forEach((r, i) => this.scouting.observePractice(this.world, this.seatTeamId, r, i));
    this.recordJudgments();
    const seen = this.inject();
    // What each of his players did in the seat's games (snaps, touches, targets, spots), for the usage promises.
    fileParticipation(this.world, this.season.takeParticipation(), (id) => this.worldTeamOf(id));
    for (const id of seen) this.scouting.observeGame(this.world, this.seatTeamId, id);
    // The locker room (audit item 8): the talks queued for each seat game are given and scored, then the
    // room's week (losing the room, L2.5.2) and the crisis engine's week (L9.1) run on the user's team.
    const coachId = this.world.userPersonId;
    if (coachId !== null) for (const id of seen) giveTalks(this.world, this.seatTeamId, coachId, id);
    const locker = lockerRoomWeek(this.world, this.seatTeamId, this.level);
    // One-on-one talks and promises (L1.2, L1.3): due promises are judged on this week's roles.
    this.lastTalks = playerTalksWeek(this.world, this.seatTeamId, rosterStandings(this.world, this.seatTeamId), this.promiseContext());
    this.lastPass = { practices, gamesSeen: seen.length, locker };
    // Owner meetings and requests on his head chair (L5.1.2, L5.1.3), before the turnover reads the relationship.
    ownerWeek(this.world);
    // The staff work week (S3.1.1): the week just worked is graded against the film, and the coming week opens.
    this.lastStaffWeek = runStaffWorkWeek(this.staffWorkContext());
    if (this.world.week < this.schedule.weeksInSeason(this.world)) loop.runWeek(this.world, this.systems);
    this.noteCoachFile();
  }

  /**
   * E3.3: once his coach file exists, look at it after every world pass, so a job he lost or left this week is
   * settled in the week it ended (exit-money.ts), not when his screens next open. A world nobody opened his
   * screens in (tests, the bare new game) is left as it is.
   */
  private noteCoachFile(): void {
    const u = this.world.userPersonId;
    if (u !== null && coachStateOf(this.world, u)) ensureCoachState(this.world, u);
  }

  /**
   * One week with no seat game left to play: the season session's step, then the world's weekly pass.
   * Throws while the seat's game of the week is unplayed. Returns false once the season is over.
   */
  advanceWeek(): boolean {
    if (this.over()) return false;
    // Out of work at the seat team (fired, or gone to another job): the staff plays its games (CY-17). The step runs the world's pass.
    if (!this.onSeatStaff() && this.season.nextSeatGame()) this.season.delegateGame(); else this.season.advance();
    return !this.over();
  }

  /**
   * I8.2.2: the head coach's halftime talk in the seat game on the console (open it with `halftimeStop` to have the
   * game wait at halftime). Scored by the I1.6.1 rules; the second half's opening focus carries it.
   */
  halftimeTalk(theme: gameday.PregameTheme): { readonly z: number; readonly untilGameMin: number } {
    const session = this.season.openSession;
    if (!session) throw new Error('career year: no game is open on the console');
    if (!session.atHalftime && !session.halftime) throw new Error('career year: the game is not at halftime');
    const t = halftimeTalk(this.world, this.seatTeamId, theme, session.game.gameType === 'postseason', session.rules.num('clock.period_length_s'), this.seatOpponent(session.situation().gameId));
    session.halftimeTalk(t.z, t.untilGameMin);
    return t;
  }

  /** Hold a one-on-one talk with a player, optionally with a promise (L1.2.1, L1.3.1). */
  talkTo(req: TalkRequest): TalkOutcome { return talkTo(this.world, this.seatTeamId, this.level, rosterStandings(this.world, this.seatTeamId), req, this.promiseContext()); }
  /** What the promise tests read beyond the world (player-talks PromiseContext): practices, the seat's rules, the season's stage. */
  promiseContext(): PromiseContext {
    return { practices: this.practice.history, rule: (k) => this.bound.binding.rule(this.level, k), regularSeasonOver: this.season.stage !== 'regular' };
  }
  /** Whether the user sits in the weekly roster meeting (L5.2.3: pro, head coach or coordinator). */
  get inRosterMeeting(): boolean { return attendsRosterMeeting(this.level, userSeat(this.world, this.seatTeamId).rung); }
  /** Raise a player in the roster meeting with the role predicted for him (L5.2.3); keeps a speak-to-GM promise. */
  raiseInRosterMeeting(playerId: number, predicted: careerBosses.PredictedRole): RaisedPlayer {
    return raiseInRosterMeeting(this.world, this.level, userSeat(this.world, this.seatTeamId).rung, rosterStandings(this.world, this.seatTeamId), playerId, predicted);
  }
  /** Players raised in roster meetings so far (L5.2.3). */
  rosterMeetingLog(): readonly RaisedPlayer[] { return rosterMeetingState(this.world).raised; }
  /** The meeting screen (O4.4.2) about one player, or the promise tracker alone. */
  meeting(subjectId: number | null = null): MeetingView { return buildMeeting(meetingInputs(this.world, this.seatTeamId, this.level, rosterStandings(this.world, this.seatTeamId), subjectId)); }
  /** Demotion prompts waiting for an answer (L1.2.3). */
  demotions(): readonly careerPlayers.DemotionPrompt[] { return playerTalksState(this.world).demotions; }
  answerDemotion(playerId: number, choice: careerPlayers.DemotionChoice): void { answerDemotion(this.world, playerId, choice); }

  /** The acts each open crisis on the user's team offers him (L9.3.1). */
  crisisOptions(): ReturnType<typeof crisisOptions> { return crisisOptions(this.world, this.seatTeamId, this.level); }

  /** The user takes one act on an open crisis (L9.3.1); its relationship orders apply at once. */
  takeCrisisAct(crisisId: number, input: crisis.ActInput): ReturnType<typeof takeCrisisAct> {
    return takeCrisisAct(this.world, this.seatTeamId, this.level, crisisId, input);
  }

  /** Closes the seat's game played on the console (`season.openGame`): its step, then the world's pass. */
  finishGame(): seasons.GameOutcome {
    if (!this.onSeatStaff()) throw new Error('career year: he holds no job on the seat team; its games are the staff\'s');
    return this.season.finishGame(); // its step runs the world's pass
  }

  /** The staff runs the week: the seat's game, if it has one, is delegated; then the step and the world's pass. */
  delegateWeek(): boolean {
    if (this.over()) return false;
    if (this.season.nextSeatGame()) this.season.delegateGame(); else this.season.advance(); // the step runs the world's pass
    return !this.over();
  }

  /**
   * The offseason: once the season session is final, the world plays out its remaining weeks, then its
   * season point (development, aging, cohorts, leaving, the Hall of Fame). The next season starts.
   */
  runOffseason(): loop.SeasonSummary {
    if (this.season.stage !== 'final') throw new Error('career year: the season is not over');
    for (const id of this.inject()) this.scouting.observeGame(this.world, this.seatTeamId, id);
    while (this.world.week < this.schedule.weeksInSeason(this.world)) loop.runWeek(this.world, this.systems);
    // The owner's season review after the last game (L5.1.2, OO-15), before the season point turns the year.
    openSeasonReview(this.world);
    const summary = loop.runSeasonPoint(this.world, this.systems, { weeksInSeason: this.schedule.weeksInSeason(this.world) });
    this.injected.clear();
    this.ahead.clear();
    this.rosterState = null; // a new league year: the rosters are read again from the world the season point moved
    this.practice.newSeason();
    this.season.onStep = null;
    this.season.onPrepare = null;
    this.followJob();
    this.season = this.newSeason();
    this.hook();
    this.bindRoom();
    this.mapTeams();
    this.bindBooks();
    // The spring before the draft: the club's assistants go out on the pro days (draft-circuit.ts, DC-02).
    openCircuit(this.circuitContext());
    return summary;
  }

  /** `runOffseason` with the world's remaining weeks played in `pool` first, week by week. */
  async runOffseasonIn(pool: WeekPool, onProgress?: (p: WeekProgress) => void): Promise<loop.SeasonSummary> {
    if (this.season.stage !== 'final') throw new Error('career year: the season is not over');
    for (const id of this.inject()) this.scouting.observeGame(this.world, this.seatTeamId, id);
    while (this.world.week < this.schedule.weeksInSeason(this.world)) {
      await this.playWorldWeekIn(pool, onProgress);
      loop.runWeek(this.world, this.systems);
    }
    return this.runOffseason();
  }

  view(): CareerYearView {
    const world = this.world;
    return {
      seasonYear: this.world.date.seasonYear, worldWeek: this.world.week, worldWeeks: this.schedule.weeksInSeason(this.world),
      seasonStage: this.season.stage, seatTeamId: this.seatTeamId, seasons: this.world.seasons.length, people: this.world.people.size,
      // Computed when read: hashing a big world takes seconds.
      get worldHash() { return loop.worldHash(world); },
    };
  }

  save(): CareerYearSave {
    return this.saveWith(encodePlain(loop.packWorld(this.world)));
  }

  /**
   * The save with the world's people left out of `world` and handed over as the live table: the save writer stores
   * them itself (career-save.ts, people in columns, only the groups that changed), so they are never copied here.
   */
  saveLean(): { readonly save: CareerYearSave; readonly people: ReadonlyMap<number, PersonRecord> } {
    const { people: _copy, ...rest } = loop.packWorld(this.world);
    return { save: this.saveWith(encodePlain(rest)), people: this.world.people };
  }

  private saveWith(world: unknown): CareerYearSave {
    return { version: 1, seatTeamId: this.seatTeamId, world, season: this.season.save(), injected: [...this.injected].sort((a, b) => a - b),
      practice: this.practice.save(), scouting: this.scouting.save(), recruiting: this.recruiting.save(), offseason: this.offseason.save(),
      ...(this.rosterState ? { rosters: this.rosterState } : {}),
      ...(this.bookCallers ? { bookCallers: this.bookCallers } : {}),
      cutdown: this.cutdown.save(),
    };
  }
}

/** Who stands where for both clubs of a world game (null: placeholder rosters), to check a game played ahead. */
function teamSig(teams: readonly [SimTeam, SimTeam] | null): string {
  return teams ? JSON.stringify(teams.map((t) => [t.depth, t.players.map((p) => [p.playerId, p.attributes, p.gameDay])])) : 'placeholder';
}
