// What the career root needs from the season (handoff item D). The host (App.tsx) adapts the app-services
// season session to this port, so the screens never hold football logic (P1.2.2) and tests can drive the
// root with a scripted season.
import type { gameCallingCommands, gameFrame, newgame, play, presentationLive } from '@gm/app-services';
import type { RouteSources } from '../routes.ts';
import type { AdvanceTarget } from '../screens/home/view.ts';

export type GameSession = gameCallingCommands.GameCallingSession;

/** The user's seat in the open game when he is below head coach (G-79): his line, headset, panel and role report. */
export type LiveSeat = play.LiveSeat;

export interface StandingRow { readonly teamId: number; readonly name: string; readonly w: number; readonly l: number; readonly t: number; readonly pf: number; readonly pa: number; readonly seat: boolean }

/** The season as the office shows it today: plain facts, no true ratings (MA-48). */
export interface SeasonToday {
  readonly teamName: string;
  readonly level: 'pro' | 'college';
  readonly seasonYear: number;
  /** Day of the season from 0, for the date line. */
  readonly dayIndex: number;
  /** "Week 3", "Wild card round"; a text key or plain words from the season session. */
  readonly stageLabel: string;
  readonly record: { readonly w: number; readonly l: number; readonly t: number };
  /** The seat's next game; null when the season is over for the seat. */
  readonly nextGame: { readonly opponentId: number; readonly opponent: string; readonly home: boolean; readonly daysToGame: number } | null;
  /** The seat's last result as a line ("W 24-17 vs Harbor City"), or null before the first game. */
  readonly lastResult: string | null;
  /** The seat's league or conference table. */
  readonly standings: readonly StandingRow[];
  readonly seasonOver: boolean;
  readonly champion: string | null;
}

/** The live field of the open game: the plays the resolver drew, for the field view and the sound stage. */
export interface LiveField {
  /** New plays since the last call, oldest first; a play with no trajectory (reference resolver) never appears. */
  take(): readonly presentationLive.LivePlay[];
  readonly geometry: GameSession['geometry'];
  readonly userSide: 0 | 1;
  readonly level: 'pro' | 'college';
  readonly colours: readonly [{ readonly primary: string; readonly alternate: string }, { readonly primary: string; readonly alternate: string }];
}

/** Games of the current batch played so far (the week's other games, off the main thread). */
export interface WeekProgress { readonly done: number; readonly total: number }
export type OnWeekProgress = (p: WeekProgress) => void;

/** The seat's week as the office shows it today (H1.1.1, H1.1.3): the day's blocks, done or to come. */
export interface WeekToday {
  /** Day of the season from 0 that the blocks belong to. */
  readonly dayIndex: number;
  readonly blocks: readonly {
    readonly blockId: string; readonly label: string; readonly startMinute: number; readonly minutes: number;
    /** The user leads it (H1.4.2): it is his unless he hands it to staff. */
    readonly mine: boolean; readonly done: boolean;
    /** Role that leads the block (H1.4.2), shown as "run by" when it is not the user's. */
    readonly leader?: string;
  }[];
  /** Minutes of blocks the user leads that are still to come this week. */
  readonly minutesLeftThisWeek: number;
  /** Blocks the user leads that "to game day" hands to staff (H1.1.3 confirmation). */
  readonly runsWithout: readonly { readonly blockId: string; readonly label: string; readonly dayIndex: number }[];
}

export interface CareerPort {
  today(): SeasonToday;
  /** The seat's week today, or null outside a game week (a bye, the season over). */
  week?(): WeekToday | null;
  /**
   * One H1.1.3 control: next block, end of the day, next decision, or game day. Like `advanceToGameDay`, a port
   * that plays the other games in workers returns a promise when the control first plays bye weeks.
   */
  advance?(target: AdvanceTarget, onProgress?: OnWeekProgress): void | Promise<void>;
  /**
   * Plays every other game up to the seat's next game day (byes included). A port that plays them in workers
   * returns a promise and reports each batch through `onProgress`; a port that plays them in place returns nothing.
   */
  advanceToGameDay(onProgress?: OnWeekProgress): void | Promise<void>;
  /** Opens the seat's game on game day; the opponent calls through the coach AI. */
  startGame(): GameSession;
  /** Records the finished game in the season and the world. */
  finishGame(session: GameSession, onProgress?: OnWeekProgress): void | Promise<void>;
  /**
   * Keeps the game day's frame record (pregame, halftime, postgame choices and their effects) in the career's
   * world before `finishGame` saves it (play/game-day.ts). Absent where the career has no world (quick start).
   */
  keepFrame?(session: GameSession, record: gameFrame.FrameRecord): void;
  /**
   * A talk given on the frame (pregame before kickoff, halftime while the frame holds the clock) reaches this game's
   * team focus with the room's own scoring (locker room). Absent where the career has no world.
   */
  frameTalk?(session: GameSession, when: 'pregame' | 'halftime', theme: string): void;
  /**
   * The real inputs of the open game's frame at the head chair: the stakes (C3) and the room's talk inputs (expectation
   * from the two records, young share, credibility, repeats, Victory Mondays granted). Null below head coach (the
   * boss's talks) or where the career has no world; the frame then uses its neutral values.
   */
  frameContext?(session: GameSession): { readonly stakes: 'low' | 'normal' | 'high'; readonly context: gameFrame.FrameTalkContext } | null;
  /** The staff coaches the seat's game (K6); the season moves on. */
  delegateGame(onProgress?: OnWeekProgress): void | Promise<void>;
  /**
   * The offseason, once the season is over: the world's season point (development, aging, retirements, the
   * draft, free agency, recruiting), then the next season opens. Absent where the career has no live world.
   */
  offseason?(onProgress?: OnWeekProgress): void | Promise<void>;
  /** The live field of the open game, or null when none is open. */
  liveField(session: GameSession): LiveField | null;
  /**
   * The user's game-day seat in the open game (S5, O7.4.1), or null when he is the head coach or holds no seat in a
   * world (quick start). The same object for the whole game.
   */
  liveSeat?(session: GameSession): LiveSeat | null;
  /** The season line in the user's seat (S5.5.1), the open game counted: null under three games in the role or with no seat. */
  seatSeasonLine?(session: GameSession): ReturnType<play.LiveSeat['report']> | null;
  /**
   * The hubs' route sources from the season (lane A item 2: app-root/sources/<hub>.ts). `redraw` asks the root
   * to draw again after a screen's command changed the season's desk.
   */
  routeSources?(redraw: () => void): RouteSources;
  /** Player and team names for the play log (observed names only). */
  names(session: GameSession): { playerName(id: number): string; teamName(side: 0 | 1): string; staffName?(personId: number): string | null };
  /** Route sources of the hubs (app-root/sources), fed from the running season; none for a scripted season. */
  sources?(): Partial<RouteSources>;
  /** Calls `redraw` whenever a hub's state changes outside the season (an edit on a football screen); returns the unsubscribe. */
  subscribe?(redraw: () => void): () => void;
  /**
   * The generated world behind the career and the seat in it, when the career started from the new-game
   * picker; absent or null for a quick start (no world). The team screens read it through the observer.
   */
  seatWorld?(): SeatWorld | null;
}

/** The world the seat lives in, the seat's world team id, the user's person id, and the league rules file. */
export interface SeatWorld {
  readonly world: newgame.StartedWorld;
  readonly teamId: number;
  readonly userPersonId: number | null;
  readonly level: 'pro' | 'college';
  /** The league rules file the season was built from (roster limits, C5). */
  readonly leagueRules: { readonly values?: readonly { readonly key: string; readonly value: unknown; readonly factId?: string }[] } | undefined;
  /** The season's rule set id (B2 players on the field for the depth chart); absent leaves the depth chart unbound. */
  readonly ruleSetId?: string;
  /** Hands the user's depth chart to the season session, which plays the seat's games from it (M2, I6.1). */
  setDepthChart?(d: play.SeatDepth | null): void;
  /**
   * The career year running the world (absent on a quick start): its practice, scouting and recruiting desks, the
   * world's week, and the season's stage. The team screens read and command these desks; the office runs the year.
   */
  readonly year?: play.CareerYear;
}
