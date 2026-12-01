// Starts the career's season from what the new-game picker hands over (or a quick start for checks): the
// season session from app-services, adapted to the career root's port.
import { play, weekLoop, type newgame } from '@gm/app-services';
import { careerPortFromSeason, type SeasonPortHost } from './season-port.ts';
import type { CareerPort, GameSession, LiveSeat, SeatWorld } from './port.ts';
import { DEFAULT_KEYMAP } from '../shell/keymap.ts';
import { hubSources } from './sources/index.ts';

/** The four league files the season is built from (world season `LeagueContent`); the shell host imports them. */
export type LeagueContent = Parameters<typeof play.SeasonPlay.start>[0];

export interface CareerSeasonStart {
  readonly level: 'pro' | 'college';
  readonly ruleSetId: string;
  readonly seasonYear: number;
  readonly seedHex: string;
  /** The seat: a content key, or a team of the generated world (the picker's LiveWorld). */
  readonly seat: { readonly key: string } | { readonly world: play.WorldTeams; readonly teamId: number };
  /** A season saved earlier (the career save): the season continues from it instead of starting fresh. */
  readonly restore?: play.SeasonPlaySave;
  /** The coach's football desk saved earlier (playbook, plans, call sheets, drawn plays): put back before the season opens. */
  readonly restoreDesk?: CareerDeskSave;
  /** The picker's whole world and the user's person id, for the team screens (absent on a quick start). */
  readonly live?: { readonly world: newgame.StartedWorld; readonly userPersonId: number | null };
  /**
   * The career year that keeps the world running (X12.1): its season is the one played here, every step of it
   * runs the world's week, and the offseason runs the world's season point and opens the next season. Absent
   * on a quick start (no world).
   */
  readonly year?: play.CareerYear;
  /** The seat's film room from earlier seasons or the save (P5.4.1): its games and the film work carry on. */
  readonly film?: weekLoop.SeatFilmRoom;
}

/** The seat's football desk and play designer in the career save. */
export interface CareerDeskSave {
  readonly football: play.FootballDeskSave;
  readonly designer: play.PlayDesignerSave;
}

/** What the shell host supplies. Without `consoleConfig` the console calls from the football desk's sheets. */
export type CareerHost = Omit<SeasonPortHost, 'level' | 'seasonYear' | 'consoleConfig' | 'football' | 'film' | 'filmChanged'> & {
  readonly consoleConfig?: SeasonPortHost['consoleConfig'];
  /** Key bindings for the desk's console setup (sheet key hints skip the console's own keys). */
  readonly bindings?: readonly { readonly context: string; readonly keys: readonly string[] }[];
  /** Called with the season's save after every step the career takes (game day reached, game recorded, game delegated). */
  readonly onSeasonChange?: (save: play.SeasonPlaySave) => void;
  /** Called with the desk's save whenever the coach's football work changed (an edit, a published play, a game prepared for). */
  readonly onDeskChange?: (save: CareerDeskSave) => void;
  /**
   * The offseason, once the season is over (career year only): the host runs the world's season point and opens
   * the next season with a fresh port. The coach's desk of this season comes with it.
   */
  readonly onOffseason?: (desk: CareerDeskSave, onProgress?: (p: { readonly done: number; readonly total: number }) => void, film?: weekLoop.SeatFilmRoom) => void | Promise<void>;
  /** Called with the film room whenever a game was filed or the film screens changed it (the career save writes it). */
  readonly onFilmChange?: (film: weekLoop.SeatFilmRoom, seasonYear: number) => void;
  /**
   * His first job moved the season to his new team before a game was played (career year `jobHuntPass`): the host
   * opens the year again so every screen is built for that team.
   */
  readonly onSeatMoved?: () => void;
};

export function startCareerSeason(content: LeagueContent, s: CareerSeasonStart, host: CareerHost): CareerPort {
  const base = { ruleSetId: s.ruleSetId, seasonYear: s.seasonYear, seedHex: s.seedHex };
  const sp = s.year ? s.year.season : s.restore ? play.SeasonPlay.restore(content, s.restore) : 'key' in s.seat
    ? play.SeasonPlay.start(content, { ...base, seatTeamKey: s.seat.key })
    : play.SeasonPlay.fromWorld(content, s.seat.world, { ...base, seatTeamId: s.seat.teamId });
  // Team strips from the content (club and school primary and secondary colours).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = content as any;
  const strips = new Map<string, { primary: string; alternate: string }>();
  for (const t of [...(c.proLeague?.league?.clubs ?? []), ...(c.college?.schools ?? [])]) if (t.primaryColour && t.secondaryColour) strips.set(t.id, { primary: t.primaryColour, alternate: t.secondaryColour });
  const markets = new Map<string, number>();
  for (const t of c.proLeague?.league?.clubs ?? []) if (typeof t.marketTier === 'number') markets.set(t.id, t.marketTier);
  for (const t of c.college?.schools ?? []) if (typeof t.sizeTier === 'number') markets.set(t.id, t.sizeTier);
  // The league rules the week screens check the week against (H1.1.2), from the same file the season is built on.
  const ruleFile = s.level === 'pro' ? c.proLeagueRules : c.collegeLeagueRules;
  const weekRules = ruleFile?.values ? weekLoop.weekRules(ruleFile.values, s.level) : undefined;
  // The seat's football desk (plan item 2b): the football screens and, unless the host overrides it, the console read it.
  // The port gets no bindings, so the console takes this setup rather than the week loop's own staff sheets: an edit
  // on the call sheet is the sheet called on game day.
  const football = new play.FootballDesk({ teamId: sp.seatTeamId, ruleSetId: s.ruleSetId, level: s.level });
  if (s.restoreDesk) football.restore(s.restoreDesk.football);
  const { bindings = DEFAULT_KEYMAP.bindings, consoleConfig, onSeasonChange, onDeskChange, onOffseason, onSeatMoved, onFilmChange, ...rest } = host;
  // One film room for the seat team across seasons: the save's, the last season's, or a fresh one (a new team).
  const film = s.film && s.film.teamId === sp.seatTeamId ? s.film : new weekLoop.SeatFilmRoom(sp.seatTeamId, sp.options.seedHex);
  let filmKey = film.version;
  const filmSaved = (): void => {
    if (!onFilmChange || film.version === filmKey) return;
    filmKey = film.version;
    onFilmChange(film, s.seasonYear);
  };
  // The user's line on the head coach's game-day sheet (G-79): read from the live world's job rows at kickoff.
  const seatTeamId = s.live && 'world' in s.seat ? s.seat.teamId : null;
  const seatRole = () => (s.live && seatTeamId !== null ? play.seatRoleOf(s.live.world, seatTeamId, s.live.userPersonId) : null);
  // The boss's book gate (F14.1.1): below the head coach he calls only what he has learned of his head coach's book.
  // The week's install meetings, practice reps and self-scout film on the desk's sheets (the ones he calls from) teach it.
  const liveWorld = s.live?.world ?? null;
  const learned = () => play.learnedOf(liveWorld);
  // Below the head coach the desk's sheets are drafted from the head coach's own book, not the generic starter: a
  // new head coach (or a new job) brings a new book. As head coach he keeps the book he has built.
  let bookKey: string | null = null;
  const syncBook = (): void => {
    const b = play.bossBookOf(liveWorld);
    const key = b ? `${b.teamId}:${b.headId}` : 'own';
    if (key === bookKey) return;
    bookKey = key;
    if (b) football.adoptBook(b.ids);
  };
  syncBook();
  const weekTaught = (l: weekLoop.SeatWeekLoop): void => {
    if (!liveWorld) return;
    syncBook();
    const sheets = football.sheets();
    play.learnFromWeek(liveWorld, play.weekBookLearning(sheets, l.installFor(sheets), l.selfScout !== null));
  };
  // Names of the live world's people for the console (players in the play log, coaches on the staff strip).
  const personName = (id: number): string | null => {
    const n = s.live?.world.people.get(id)?.name;
    return n ? [n.first, n.last].filter((x) => !!x).join(' ') || null : null;
  };
  // World clubs by world team id, for the league film library (the catalogue files world ids).
  const teamName = (id: number): string | null => s.live?.world.teams.find((t) => t.id === id)?.identity.name ?? null;
  const base0 = careerPortFromSeason(sp, {
    seatRole, learned, weekTaught, syncBook, personName, teamName,
    colours: (key) => strips.get(key) ?? null, ...(weekRules ? { weekRules } : {}), venues: weekLoop.venuesOf(content, s.level), marketOf: (key) => markets.get(key) ?? null,
    ...rest, level: s.level, seasonYear: s.seasonYear, football, film, filmChanged: filmSaved,
    consoleConfig: consoleConfig ?? ((gameId) => football.consoleConfig(gameId, bindings)),
  });
  // Every step that moves the season hands its save to the host (the career save writes it).
  // A pooled step returns a promise: save once it settles, and hand the promise on so the root keeps its progress
  // line up until then and clears it after (a dropped promise left "69 of 69" up for good and saved the week before).
  const write = (): void => { onSeasonChange?.(sp.save()); deskSaved(); filmSaved(); };
  const saved = <A extends unknown[]>(f: (...a: A) => void | Promise<void>) => (...a: A): void | Promise<void> => {
    const r = f(...a);
    if (r instanceof Promise) return r.then(write);
    write();
  };
  // A calendar step saves when it opened a new week (the world ran up to it); a step inside the open week only moves
  // the seat's clock, so it does not pay for a full career write each time.
  const weekly = <A extends unknown[]>(f: (...a: A) => void | Promise<void>) => (...a: A): void | Promise<void> => {
    if (base0.week?.()) return f(...a);
    const opened = (): void => { if (base0.week?.()) write(); };
    const r = f(...a);
    if (r instanceof Promise) return r.then(opened);
    opened();
  };
  const port: CareerPort = onSeasonChange || onDeskChange || onFilmChange ? { ...base0, advanceToGameDay: saved(base0.advanceToGameDay), finishGame: saved(base0.finishGame), delegateGame: saved(base0.delegateGame), ...(base0.advance ? { advance: weekly(base0.advance) } : {}) } : base0;
  // Screens that edit hub state (the football desk) ask the root to redraw through the port's subscription.
  const redraws = new Set<() => void>();
  // The desk goes to the host only when the coach's football work changed: a desk edit, or in the designer a
  // committed edit to the open draft, a published version or design hours charged (not a selection or pen stroke).
  let deskKey = `${football.version}:0`;
  const deskSaved = (): void => {
    if (!onDeskChange) return;
    const key = `${football.version}:${designer.saveVersion}`;
    if (key === deskKey) return;
    deskKey = key;
    onDeskChange({ football: football.save(), designer: designer.save() });
  };
  const changed = () => { for (const f of redraws) f(); deskSaved(); };
  // The hubs' route sources, built once: the new-game seat hands over the generated world (its history).
  const world = s.live?.world ?? ('world' in s.seat && isStartedWorld(s.seat.world) ? s.seat.world : null);
  // The play designer draws against the season's rule set; a published version is dated by the season (G-90).
  // A published play goes in the book and the desk's content book, so it can go on the call sheet and the tick engine
  // runs it when called (Marlon, 2026-11-26). Drawn during a game, it also goes straight on the console's "Drawn in
  // game" box, marked shaky (G5.4.1): never repped as a whole. The bench runs on the next seat game.
  sp.seatPlays = (id) => football.designedPlay(id);
  // The coordinators call from the head coach's call sheets (the desk's): on the console when they hold a unit, and
  // in a game the staff play. A host's own console setup is for the console only.
  sp.seatConsole = (gameId) => football.consoleConfig(gameId, bindings);
  const onPublish = (p: Parameters<typeof football.addDesigned>[0], v: number): void => {
    const entry = football.addDesigned(p, v);
    const session = sp.openSession;
    if (session && !session.final) {
      const call = football.consoleEntry(entry.id, `in_game/${entry.id}@v${v}`, true);
      if (call) session.addCall('offense', call);
    }
    changed();
  };
  const designer = new play.PlayDesignerDesk({
    ruleSetId: s.ruleSetId, calendarLabel: () => `${s.seasonYear}, ${port.today().stageLabel}`, bookParts: () => football.playbook.parts.values(),
    onPublish, inGame: () => sp.openSession !== null && !sp.openSession.final, benchSetup: () => sp.benchSetup(),
    // Design hours are a week's hours (E7.1.1): the season's week or postseason round they were charged in.
    weekKey: () => { const t = sp.today(); return `${s.seasonYear}:${t.stage}:${t.stage === 'postseason' ? t.round : t.week}`; },
  });
  if (s.restoreDesk) designer.restore(s.restoreDesk.designer);
  deskKey = `${football.version}:${designer.saveVersion}`;
  // His first-job hunt (S2, S6): one turn of the hiring winter per "wait"; a job taken before kickoff moves the season.
  const year = s.year;
  const jobHunt = year ? {
    wait: () => { if (year.jobHuntPass().seatMoved) onSeatMoved?.(); else changed(); },
    hunting: () => { const h = year.huntState(); return !h.hired && (h.held > 0 || h.live > 0); },
  } : undefined;
  const sources = hubSources({ season: sp, content, world, football, designer, changed, print: () => globalThis.print?.(), ...(jobHunt ? { jobHunt } : {}), ...(host.filmCatalogue ? { filmCatalogue: host.filmCatalogue } : {}) });
  // The offseason: only once the season is final, and only for a career year (a bare season has no world to run on).
  const offseason = s.year && onOffseason ? {
    offseason: (onProgress?: (p: { readonly done: number; readonly total: number }) => void) => {
      if (sp.stage !== 'final') throw new Error('The season is not over yet.');
      return onOffseason({ football: football.save(), designer: designer.save() }, onProgress, film);
    },
  } : {};
  const hub = { ...port, ...offseason, sources: () => sources, subscribe: (f: () => void) => { redraws.add(f); return () => { redraws.delete(f); }; } };
  const live = s.live;
  if (!live || !('world' in s.seat)) return hub;
  const seat: SeatWorld = {
    world: live.world, teamId: s.seat.teamId, userPersonId: live.userPersonId, level: s.level,
    leagueRules: s.level === 'pro' ? c.proLeagueRules : c.collegeLeagueRules,
    ruleSetId: s.ruleSetId, setDepthChart: (d) => sp.setDepthChart(d),
    ...(s.year ? { year: s.year } : {}),
  };
  // The world's front office reads the user's offseason lists as his (draft room, free agency; OD-02 by his job).
  if (s.year) s.year.userPersonId = live.userPersonId;
  // The seat's games are played from the user's depth chart (the staff's opening chart until he edits it).
  sp.setDepthChart(play.seatDepthOf(seat.world, seat.teamId));
  // One live seat per open game, built at kickoff from the sheet and the game's rule set (headset cap).
  let seatOf: { session: GameSession; seat: LiveSeat | null } | null = null;
  const liveSeat = (session: GameSession): LiveSeat | null => {
    if (seatOf?.session === session) return seatOf.seat;
    const rules = play.seatRulesOf(session.rules);
    const day = seatRole() === null || seatRole() === 'head_coach' ? null : play.seatDayOf(live.world, seat.teamId, live.userPersonId, rules);
    // The head coach's trust, each player's room and composure come from the live world (G-79 host wiring). The
    // seat is attached to the session so the staff's calls wait for his advice card and his substitutions.
    const opts = day ? { rules, ...play.seatOptionsOf(live.world, day, live.userPersonId, session.staffChart) } : null;
    seatOf = { session, seat: day && opts ? new play.LiveSeat(day, session.situation().gameId, opts) : null };
    if (seatOf.seat) session.attachSeat(seatOf.seat);
    return seatOf.seat;
  };
  // The seat game's graded records go into the career when the game is finished (S5.5.1, `career.seat.records`),
  // before the season moves, so the season line and the career report read them after a reload.
  const keepSeat = (session: GameSession): void => {
    const ls = liveSeat(session);
    if (!ls || !session.final) return;
    play.appendSeatGame(live.world, { gameId: session.situation().gameId, seasonYear: s.seasonYear, role: ls.role, records: ls.finish(session) });
  };
  const seatSeasonLine = (session: GameSession) => {
    const ls = liveSeat(session);
    return ls ? play.seatSeasonLine(live.world, s.seasonYear, ls.role, ls.finish(session)) : null;
  };
  const finishGame: CareerPort['finishGame'] = (session, p) => { keepSeat(session); return hub.finishGame(session, p); };
  // The game day's frame record goes into the world with the seat records, before the season moves and saves.
  // At the head chair the frame's choices are his: its talks go into the room's queue (scored after the game with the
  // room's credibility) and the game balls, callouts and named answers reach the people they name.
  const keepFrame: NonNullable<CareerPort['keepFrame']> = (_session, record) => {
    if (!play.appendGameDay(live.world, record, { seasonYear: s.seasonYear, week: live.world.week })) return;
    const role = seatRole();
    if ((role !== null && role !== 'head_coach') || live.userPersonId === null) return;
    play.frameTalksToRoom(live.world, record);
    if (record.effects.dayAfter) play.dayAfterToRoom(live.world, record.effects.dayAfter);
    play.applyGameDayPeople(live.world, record, { coachId: live.userPersonId, teamId: seat.teamId });
  };
  const frameTalk: NonNullable<CareerPort['frameTalk']> = (session, when, theme) => {
    const role = seatRole();
    if (role !== null && role !== 'head_coach') return;
    const post = session.game.gameType === 'postseason';
    const th = theme as Parameters<typeof play.pregameTalkFocus>[2];
    const periodMin = session.rules.num('clock.period_length_s') / 60;
    // The themes come from the frame's own list (I1.6.1); the room refuses any other with an error.
    const g = sp.nextSeatGame();
    const opp = g && g.context.fixture.gameId === session.situation().gameId ? g.opponentId : null;
    const t = when === 'pregame' ? play.pregameTalkFocus(live.world, seat.teamId, th, post, opp) : play.halftimeTalk(live.world, seat.teamId, th, post, periodMin * 60, opp);
    session.addTalkFocus({ z: t.z, fromGameMin: when === 'pregame' ? 0 : 2 * periodMin, untilGameMin: t.untilGameMin });
  };
  // The frame's talks and day after read the room as the locker room will score them after the game. Stakes (C3):
  // a postseason game is an elimination game and a game against a rival is high (seeded rivals plus those formed by
  // play, X7.1.1 rule 3). A late-season must-win waits on the elimination math.
  const frameContext: NonNullable<CareerPort['frameContext']> = (session) => {
    const role = seatRole();
    if ((role !== null && role !== 'head_coach') || live.userPersonId === null) return null;
    const g = sp.nextSeatGame();
    const gameId = session.situation().gameId;
    if (!g || g.context.fixture.gameId !== gameId) return null;
    return {
      stakes: play.seatGameStakes(live.world, seat.teamId, g.opponentId, session.game.gameType === 'postseason'),
      context: play.frameContextOf(live.world, { teamId: seat.teamId, coachId: live.userPersonId, opponentId: g.opponentId, gameId }),
    };
  };
  return { ...hub, finishGame, keepFrame, frameTalk, frameContext, seatWorld: () => seat, liveSeat, seatSeasonLine };
}

/** The new-game picker's seat world is the whole generated world; a bare team list is not. */
function isStartedWorld(w: play.WorldTeams): w is newgame.StartedWorld {
  const x = w as Partial<newgame.StartedWorld>;
  return x.people instanceof Map && x.jobs instanceof Map && x.log !== undefined && Array.isArray(x.seasons);
}

/** First team of the level in the content: the quick start's seat (a check entry, not a career choice). */
export function firstTeamKey(content: LeagueContent, level: 'pro' | 'college'): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = content as any;
  const rows: { id: string }[] = level === 'pro' ? c.proLeague?.league?.clubs ?? [] : c.college?.schools ?? [];
  if (!rows[0]) throw new Error(`no ${level} team in the league content`);
  return rows[0].id;
}
