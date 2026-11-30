// The new-game flow's logic (X10.1, X10.3, E1.7; Marlon 2026-11-26): pick how long the past runs, from a
// few seasons up to the full span since football began in 1869; watch it being played; look it over;
// rerun it with a fresh seed as often as wanted; then confirm the coach against the world and start the
// career in the modern day. Everything is fictional. Baked master data is only read.
import * as engineCore from '@gm/engine-core';
import * as career from '@gm/career';
import { generation, loop, season, turnover } from '@gm/world';
import { appWorldContent } from './content.ts';
import { bindDraft, draftSetup, type BindingOptions } from './binding.ts';
import type { BakedHistory } from './baked.ts';
import { placeCareerUser, type BackgroundRules } from './place-user.ts';
import { SANDBOX_WORLD_KEY, isSandboxWorld } from './sandbox.ts';
import { catalogueEntry, type CatalogueGame } from '../play/film-catalogue.ts';
import { competitionLabel } from './event-lines.ts';
export { SANDBOX_WORLD_KEY, isSandboxWorld };

export const GAME_VERSION = 'gridiron-manager';
export const RULE_SET_OF_LEVEL = { pro: 'pro_2026', college: 'college_2026' } as const;

// ---------- setup ----------

export interface HistoryChoice {
  readonly seasons: number;
  readonly firstSeasonYear: number;
  /** The longest history: back to football's first season. */
  readonly full: boolean;
}

/** Offered lengths for a career start: the X10.1.1 presets below the span, then the full span from 1869. */
export function historyChoices(careerStartYear: number): HistoryChoice[] {
  const full = generation.fullHistorySeasons(careerStartYear);
  return generation.historyPresetsFor(careerStartYear).map((seasons) => ({ seasons, firstSeasonYear: generation.firstSeasonFor(careerStartYear, seasons), full: seasons === full }));
}

export interface WorldChoice {
  readonly seedHex: string;
  readonly size: generation.SizePreset;
  readonly historySeasons: number;
  readonly careerStartYear: number;
}

/** Problems with a world choice in words; empty when it may run. */
export function worldChoiceProblems(c: WorldChoice): string[] {
  const out = generation.historyChoiceProblems(c.careerStartYear, c.historySeasons);
  if (!/^[0-9a-f]{16}$/.test(c.seedHex)) out.push('seed: 16 hex digits');
  if (!generation.SIZE_PRESETS.includes(c.size)) out.push(`size: one of ${generation.SIZE_PRESETS.join(', ')}`);
  return out;
}

export interface Estimate { readonly seconds: number; readonly provisional: boolean; readonly shape: ReturnType<BakedHistory['shapeAt']> }

export function estimate(baked: BakedHistory, c: WorldChoice, benchmarkRatio = 1): Estimate {
  return {
    seconds: Math.round(baked.estimateHistorySeconds({ seasons: c.historySeasons, size: c.size, benchmarkRatio })),
    provisional: baked.provisional, shape: baked.shapeAt(c.historySeasons),
  };
}

// ---------- the run ----------

export interface Progress {
  readonly rerun: number;
  /** 0, or 1 when the first try failed validation and the run is redone with seed plus 1 (X10.3.2). */
  readonly seedStep: number;
  /** Seasons finished. */
  readonly done: number;
  readonly of: number;
  /** The season being played (or just finished) and its week; games played so far in this try. */
  readonly seasonYear: number;
  readonly week: number;
  readonly gamesPlayed: number;
  /** Champions of the season just played, by competition, with names (the ticker on the progress screen). */
  readonly champions: readonly { readonly competition: string; readonly team: string }[];
  readonly teamsActive: number;
  readonly people: number;
  readonly hallMembers: number;
  readonly elapsedMs: number;
  /** Games of the current season played so far, and the games the schedule holds for it (postseason counted from today's standings). */
  readonly seasonGamesPlayed: number;
  readonly seasonGames: number;
  /** Share of the whole run done, 0 to 1: finished seasons plus the share of the current season's games. */
  readonly fraction: number;
  /** The latest finished games of the top level, newest first, with names (the live ticker). */
  readonly recent: readonly RecentGame[];
  /** Each top-level competition's best record this season so far. */
  readonly leaders: readonly { readonly competition: string; readonly team: string; readonly wins: number; readonly losses: number; readonly ties: number }[];
}

export interface RecentGame { readonly competition: string; readonly home: string; readonly away: string; readonly homePoints: number; readonly awayPoints: number; readonly title: boolean }

/** History games use the reference resolver (ruling 2026-11-29: history seasons reference, user games tick). */
export const HISTORY_RESOLVER: season.RealResolver = 'reference';
/** A progress report at most this often (ms), plus at every new week and at least every this many games. */
const REPORT_MS = 250;
const REPORT_GAMES = 25;
const RECENT_GAMES = 4;

export interface Draft {
  readonly choice: WorldChoice;
  readonly rerun: number;
  readonly seedHex: string;
  readonly built: loop.BuiltHistory;
  readonly setup: generation.SetupRecord;
  readonly worldCode: string;
  /** Every game of the chosen history as a film catalogue entry (play/film-catalogue.ts), oldest first. */
  readonly film: readonly CatalogueGame[];
}

/** The top level: the pro league where the world has one, else every competition (the college-only early past). */
const topLevel = (w: loop.LiveWorld, competitionId: number): boolean => {
  const c = w.competitions.find((x) => x.id === competitionId);
  return !!c && (c.level === 'pro' || !w.competitions.some((x) => x.level === 'pro'));
};

/**
 * Games the schedule holds from `week` to the season's end. A postseason round whose field waits on games not yet
 * played cannot be listed: counting stops there and the next week's count adds it.
 */
function gamesFrom(w: loop.LiveWorld, schedule: loop.SchedulePort, week: number): number {
  let n = 0;
  const weeks = schedule.weeksInSeason(w);
  for (let k = week; k < weeks; k++) {
    try { n += schedule.gamesOn(w, k).length; } catch { break; }
  }
  return n;
}

/** Best win-loss record in each top-level competition from the season's results so far (ties broken by fewer losses). */
function leadersOf(w: loop.LiveWorld, seasonYear: number): Progress['leaders'] {
  const rec = new Map<number, Map<number, { w: number; l: number; t: number }>>();
  for (let i = w.results.length - 1; i >= 0; i--) {
    const r = w.results[i]!;
    if (r.seasonYear !== seasonYear) break;
    if (r.kind !== 'regular' || !topLevel(w, r.competitionId)) continue;
    let m = rec.get(r.competitionId);
    if (!m) rec.set(r.competitionId, (m = new Map()));
    const h = m.get(r.homeTeamId) ?? { w: 0, l: 0, t: 0 }, a = m.get(r.awayTeamId) ?? { w: 0, l: 0, t: 0 };
    if (r.homePoints > r.awayPoints) { h.w++; a.l++; } else if (r.homePoints < r.awayPoints) { a.w++; h.l++; } else { h.t++; a.t++; }
    m.set(r.homeTeamId, h); m.set(r.awayTeamId, a);
  }
  const out: { competition: string; team: string; wins: number; losses: number; ties: number }[] = [];
  for (const [cid, m] of [...rec].sort((x, y) => x[0] - y[0])) {
    let best: [number, { w: number; l: number; t: number }] | null = null;
    for (const e of [...m].sort((x, y) => x[0] - y[0])) {
      const [, v] = e;
      if (!best || v.w - v.l > best[1].w - best[1].l || (v.w - v.l === best[1].w - best[1].l && v.w > best[1].w)) best = e;
    }
    if (best) out.push({ competition: compName(w, cid), team: teamName(w, best[0]), wins: best[1].w, losses: best[1].l, ties: best[1].t });
  }
  return out;
}

const teamName = (w: loop.LiveWorld, id: number): string => w.teams.find((t) => t.id === id)?.identity.name ?? `team ${id}`;
const compName = (w: loop.LiveWorld, id: number): string => competitionLabel(w.competitions.find((c) => c.id === id)?.name ?? `competition ${id}`);

/**
 * Generate draft `rerun` of the past for a world choice. Rerun 0 uses the chosen seed; each rerun derives
 * a fresh seed from it (loop.rerunSeedHex), so the seed and the rerun count name the world.
 */
export function runDraft(
  c: WorldChoice, rerun: number,
  opts: {
    readonly onProgress?: (p: Progress) => void; readonly now?: () => number; readonly binding?: BindingOptions;
    /** The resolver `binding.games` plays on, for the film catalogue (default the real game's, as the app plays). */
    readonly filmResolver?: season.RealResolver;
  } = {},
): Draft {
  const problems = worldChoiceProblems(c);
  if (problems.length) throw new Error(`world choice refused: ${problems.join('; ')}`);
  const now = opts.now ?? (() => 0);
  const t0 = now();
  let current: loop.LiveWorld | null = null;
  let currentStep = 0;
  let done = 0, games = 0, lastWeek = -1, lastChampions: Progress['champions'] = [];
  let schedule: loop.SchedulePort | null = null;
  let seasonOf = -1, seasonPlayed = 0, seasonGames = 0, lastReportAt = -Infinity, sinceReport = 0;
  let recent: RecentGame[] = [];
  let shown = 0;
  const setupOf = (seedHex: string) => draftSetup({ ...c, seedHex });
  const base = opts.binding?.games ?? season.historyGamePort({ resolver: HISTORY_RESOLVER });
  const report = (seasonYear: number, week: number, of: number) => {
    const w = current!;
    const share = seasonGames > 0 ? Math.min(1, seasonPlayed / seasonGames) : 0;
    lastReportAt = now(); sinceReport = 0;
    // The bar never runs backward when a postseason round joins the count.
    shown = Math.max(shown, of > 0 ? Math.min(1, (week === -1 ? done : done + share) / of) : 1);
    opts.onProgress?.({
      rerun, seedStep: currentStep, done, of, seasonYear, week, gamesPlayed: games, champions: lastChampions,
      teamsActive: w.teams.filter((t) => loop.isActive(w, t.id, seasonYear)).length,
      people: w.people.size, hallMembers: w.hall.members.length, elapsedMs: now() - t0,
      seasonGamesPlayed: seasonPlayed, seasonGames,
      fraction: shown,
      recent, leaders: week === -1 ? [] : leadersOf(w, seasonYear),
    });
  };
  // Progress inside a season too: a report as each week starts and every quarter second (or 25 games) while it plays.
  // The save's film catalogue keeps each history game's input (placeholder rosters: id, seed and rule set) to replay it.
  let film: CatalogueGame[] = [];
  const filmResolver = opts.filmResolver ?? (opts.binding?.games ? season.DEFAULT_REAL_RESOLVER : HISTORY_RESOLVER);
  const weekStart = (req: loop.GameRequest) => {
    if (req.seasonYear !== seasonOf) { seasonOf = req.seasonYear; seasonPlayed = 0; recent = []; }
    if (req.week !== lastWeek) {
      lastWeek = req.week;
      // Each new week: games played plus the games the schedule holds from here (later postseason rounds once they are set).
      if (schedule) seasonGames = seasonPlayed + gamesFrom(req.world, schedule, req.week);
      report(req.seasonYear, req.week, c.historySeasons);
    }
  };
  const games$: loop.GamePort = (req) => {
    weekStart(req);
    return account(req, base(req));
  };
  // With a pool the week's games come back together (parallel.ts); each is then counted as if played in turn.
  const batch = opts.binding?.gamesBatch;
  const gamesBatch$: loop.GameBatchPort | undefined = batch && ((reqs) => {
    if (reqs.length > 0) weekStart(reqs[0]!);
    const played = batch(reqs);
    return reqs.map((r, i) => account(r, played[i]!));
  });
  const account = (req: loop.GameRequest, played: loop.GamePlayed): loop.GamePlayed => {
    games++; seasonPlayed++; sinceReport++;
    // A postseason bracket set from today's standings can differ from the one played: never show more played than held.
    if (seasonPlayed > seasonGames) seasonGames = seasonPlayed;
    film.push(catalogueEntry(req, played, filmResolver));
    if (topLevel(req.world, req.game.competitionId)) {
      recent = [{
        competition: compName(req.world, req.game.competitionId), home: teamName(req.world, req.game.homeTeamId), away: teamName(req.world, req.game.awayTeamId),
        homePoints: played.homePoints, awayPoints: played.awayPoints, title: req.game.title,
      }, ...recent].slice(0, RECENT_GAMES);
    }
    if (sinceReport >= REPORT_GAMES || now() - lastReportAt >= REPORT_MS) report(req.seasonYear, req.week, c.historySeasons);
    return played;
  };
  const make = bindDraft(setupOf, {
    ...opts.binding,
    games: games$,
    ...(gamesBatch$ ? { gamesBatch: gamesBatch$ } : {}),
    onSeason: (s, d) => {
      const w = current!;
      done = d; lastWeek = -1;
      lastChampions = Object.entries(s.champions).map(([cid, tid]) => ({ competition: compName(w, Number(cid)), team: teamName(w, tid) }));
      report(s.seasonYear, -1, c.historySeasons);
    },
  });
  const draft = loop.draftHistory(c.seedHex, rerun, (seedHex, step) => {
    const parts = make(seedHex, step);
    current = parts.world; schedule = parts.plan.schedule;
    currentStep = step; done = 0; games = 0; lastWeek = -1; lastChampions = []; film = [];
    seasonOf = -1; seasonPlayed = 0; seasonGames = 0; recent = []; shown = 0;
    return parts;
  });
  const setup = draft.built.world.setup;
  return { choice: c, rerun, seedHex: draft.seedHex, built: draft.built, setup, worldCode: generation.worldCode(setup, GAME_VERSION, appWorldContent().content.contentVersion), film };
}

// ---------- the review ----------

export interface ReviewTeam {
  readonly id: number; readonly name: string; readonly competition: string; readonly level: string;
  readonly founded: number; readonly folded: number | null; readonly titles: number;
  readonly wins: number; readonly losses: number; readonly ties: number;
}
export interface ReviewSeason { readonly seasonYear: number; readonly games: number; readonly points: number; readonly champions: readonly { readonly competition: string; readonly teamId: number; readonly team: string }[] }
export interface ReviewCoach {
  readonly personId: number; readonly name: string; readonly headSeasons: number; readonly teams: readonly string[]; readonly titles: number;
  /** Levels the coach was a head coach at: pro, college, or both. */
  readonly level: 'pro' | 'college' | 'both';
  /** Wins, losses and ties as head coach over the past. */
  readonly wins: number; readonly losses: number; readonly ties: number;
}
export interface ReviewHall { readonly personId: number; readonly name: string; readonly hall: string; readonly kind: 'player' | 'coach'; readonly season: number; readonly charter: boolean }

/** What the review screen draws. Plain data, so it crosses the worker boundary as it is. */
export interface DraftReview {
  readonly rerun: number;
  readonly seedHex: string;
  readonly seedStep: number;
  readonly worldCode: string;
  readonly firstSeasonYear: number;
  readonly careerStartYear: number;
  readonly seasonsRun: number;
  readonly validation: { readonly pass: boolean; readonly failures: readonly string[]; readonly notChecked: readonly string[] };
  readonly failedTwice: boolean;
  /** Steps whose owning system is not built yet: the history ran without them. */
  readonly unbound: readonly { readonly step: string; readonly reason: string }[];
  readonly people: { readonly active: number; readonly inactive: number; readonly deceased: number };
  /** Newest first. */
  readonly seasons: readonly ReviewSeason[];
  readonly teams: readonly ReviewTeam[];
  readonly coaches: readonly ReviewCoach[];
  readonly hall: readonly ReviewHall[];
}

const personName = (w: loop.LiveWorld, id: number): string => { const p = w.people.get(id); return p ? `${p.name.first} ${p.name.last}` : `person ${id}`; };

/** The review of a draft. Every head coach of the past is listed (the screen sorts and filters them); `coachRows` caps it only for tools. */
export function reviewOf(d: Draft, coachRows = Number.POSITIVE_INFINITY): DraftReview {
  const w = d.built.world;
  const titles = new Map<number, number>();
  for (const s of w.seasons) for (const tid of Object.values(s.champions)) titles.set(tid, (titles.get(tid) ?? 0) + 1);
  const record = new Map<number, { wins: number; losses: number; ties: number }>();
  for (const s of w.seasons) for (const [tid, r] of Object.entries(s.records)) {
    const e = record.get(Number(tid)) ?? { wins: 0, losses: 0, ties: 0 };
    e.wins += r.wins; e.losses += r.losses; e.ties += r.ties;
    record.set(Number(tid), e);
  }
  const compOf = new Map(w.competitions.flatMap((c) => c.teamIds.map((t) => [t, c] as const)));
  const teams: ReviewTeam[] = w.teams.map((t) => {
    const span = w.teamSpans.get(t.id);
    const r = record.get(t.id) ?? { wins: 0, losses: 0, ties: 0 };
    const c = compOf.get(t.id);
    return {
      id: t.id, name: t.identity.name, competition: c ? competitionLabel(c.name) : '', level: c?.level ?? '', founded: span?.founded ?? d.setup.firstSeasonYear,
      folded: span?.folded ?? null, titles: titles.get(t.id) ?? 0, ...r,
    };
  }).filter((t) => t.founded < d.choice.careerStartYear)
    .sort((a, b) => b.titles - a.titles || b.wins - a.wins || a.id - b.id);

  const head = new Map<number, { seasons: number; teams: Set<number>; titles: number; levels: Set<string>; wins: number; losses: number; ties: number }>();
  const champOf = new Map(w.seasons.map((s) => [s.seasonYear, new Set(Object.values(s.champions))]));
  const seasonByYear = new Map(w.seasons.map((s) => [s.seasonYear, s]));
  for (const s of w.staffSeasons) {
    if (s.headCoachId === null) continue;
    const e = head.get(s.headCoachId) ?? { seasons: 0, teams: new Set<number>(), titles: 0, levels: new Set<string>(), wins: 0, losses: 0, ties: 0 };
    e.seasons++; e.teams.add(s.teamId);
    const lv = compOf.get(s.teamId)?.level;
    if (lv) e.levels.add(lv);
    const r = seasonByYear.get(s.seasonYear)?.records[s.teamId];
    if (r) { e.wins += r.wins; e.losses += r.losses; e.ties += r.ties; }
    if (champOf.get(s.seasonYear)?.has(s.teamId)) e.titles++;
    head.set(s.headCoachId, e);
  }
  const coaches: ReviewCoach[] = [...head.entries()]
    .sort((a, b) => b[1].titles - a[1].titles || b[1].seasons - a[1].seasons || a[0] - b[0]).slice(0, coachRows)
    .map(([id, e]) => ({
      personId: id, name: personName(w, id), headSeasons: e.seasons, teams: [...e.teams].sort((a, b) => a - b).map((t) => teamName(w, t)), titles: e.titles,
      level: e.levels.size > 1 ? 'both' as const : e.levels.has('pro') ? 'pro' as const : 'college' as const, wins: e.wins, losses: e.losses, ties: e.ties,
    }));

  const last = w.seasons.at(-1);
  return {
    rerun: d.rerun, seedHex: d.seedHex, seedStep: d.built.seedStep, worldCode: d.worldCode, firstSeasonYear: d.setup.firstSeasonYear,
    careerStartYear: d.choice.careerStartYear, seasonsRun: d.built.report.seasonsRun,
    validation: { pass: d.built.validation.pass, failures: d.built.validation.failures, notChecked: d.built.validation.notChecked },
    failedTwice: d.built.failedTwice, unbound: d.built.report.unbound,
    people: last?.people ?? { active: w.people.size, inactive: 0, deceased: 0 },
    seasons: [...w.seasons].reverse().map((s) => ({
      seasonYear: s.seasonYear, games: s.games, points: s.points,
      champions: Object.entries(s.champions).map(([cid, tid]) => ({ competition: compName(w, Number(cid)), teamId: tid, team: teamName(w, tid) })),
    })),
    teams, coaches,
    hall: w.hall.members.map((m) => ({ personId: m.personId, name: personName(w, m.personId), hall: m.hallId, kind: m.kind, season: m.ballotSeason, charter: m.charter })),
  };
}

// ---------- the coach, confirmed against the world (E1.7.1 checks 5 and 8 read the world) ----------

/** The teams the team picker offers: those with a season he can play (world turnover seatableTeam). */
export function seatableCreationTeams(w: loop.LiveWorld, careerStartYear: number): career.coach.CreationWorld['teams'] {
  return creationWorld(w, careerStartYear).teams.filter((t) => turnover.seatableTeam(w, t.id));
}

/** E1.6.2 and E1.2.2 read the generated world: teams by level, head coach stints, staff seasons, vacancies. */
export function creationWorld(w: loop.LiveWorld, careerStartYear: number): career.coach.CreationWorld {
  // All active teams: the written past (mentors, head seasons) reads this list, so it must not change for saves rebuilt from their recipe. The seat is filtered separately (`entrySeatTeamId`, the picker).
  const teams = w.teams.filter((t) => loop.isActive(w, t.id, careerStartYear)).map((t) => ({ id: t.id, level: turnover.levelOfTeam(w, t.id) as career.coach.Level }));
  const rows = [...w.staffSeasons].sort((a, b) => a.teamId - b.teamId || a.seasonYear - b.seasonYear);
  const lastSeason = w.seasons.at(-1)?.seasonYear ?? careerStartYear - 1;
  const stints: career.coach.HeadStint[] = [];
  let cur: { personId: number; teamId: number; firstSeason: number; lastSeason: number } | null = null;
  const flush = () => { if (cur) stints.push({ ...cur, lastSeason: cur.lastSeason >= lastSeason ? null : cur.lastSeason, offensiveFamily: null, defensiveFamily: null }); cur = null; };
  for (const r of rows) {
    if (r.headCoachId === null) { flush(); continue; }
    if (cur && cur.personId === r.headCoachId && cur.teamId === r.teamId && r.seasonYear === cur.lastSeason + 1) cur.lastSeason = r.seasonYear;
    else { flush(); cur = { personId: r.headCoachId, teamId: r.teamId, firstSeason: r.seasonYear, lastSeason: r.seasonYear }; }
  }
  flush();
  const staffSeasons = w.staffSeasons.flatMap((s) => s.staffIds.map((personId) => ({ personId, teamId: s.teamId, seasonYear: s.seasonYear })));
  const heldNow = new Set(stints.filter((s) => s.lastSeason === null).map((s) => s.teamId));
  // X10 dating rule: written years before the first history season have no people in the world.
  const firstRecordedSeason = w.seasons[0]?.seasonYear ?? careerStartYear;
  return { year: careerStartYear, teams, headStints: stints, staffSeasons, vacantTeamIds: teams.map((t) => t.id).filter((id) => !heldNow.has(id)), firstRecordedSeason };
}

/** What his background needs from the rules: college seasons of competition (rule set) and the college end age (E1.5.1). */
export function backgroundRules(): BackgroundRules {
  const n = appWorldContent().lookup.college('eligibility.seasons_of_competition');
  if (n === undefined) throw new Error('rule set lacks eligibility.seasons_of_competition');
  return { seasonsOfCompetition: n, ageBase: career.coach.param('ageBase') };
}

/** The S3.3.4 graduate assistant limits creation checks, from the college rule set. */
export function coachRules(): career.coach.CoachRules {
  const lk = appWorldContent().lookup.college;
  const gaMaxSeasons = lk('staff.ga_max_seasons'), gaDegreeWindowYears = lk('staff.ga_degree_window_years');
  if (gaMaxSeasons === undefined || gaDegreeWindowYears === undefined) throw new Error('rule set lacks staff.ga_max_seasons or staff.ga_degree_window_years');
  return { gaMaxSeasons, gaDegreeWindowYears };
}

export function validateCoach(d: Draft, choices: career.coach.CreationChoices): career.coach.Validation {
  return career.coach.validateCreation(choices, creationWorld(d.built.world, d.choice.careerStartYear), coachRules());
}

// ---------- the start ----------

/**
 * What the career starts from. The world is the chosen draft's world, in the season the career starts;
 * the setup, seed and rerun count rebuild it exactly (the history is a pure function of them).
 */
export interface CareerStart {
  readonly setup: generation.SetupRecord;
  readonly baseSeedHex: string;
  readonly rerun: number;
  readonly seedHex: string;
  readonly seedStep: number;
  readonly worldCode: string;
  readonly worldHash: string;
  readonly careerStartYear: number;
  /** The level the coach starts at, and its rule set id. */
  readonly level: 'pro' | 'college';
  readonly ruleSetId: string;
  /**
   * The coach's team: his first job's team, or the home program, or (starting with neither) an entry seat
   * at a program of his level drawn from the world seed (S2: the nobody starts on a staff's bottom rung).
   */
  readonly seatTeamId: number;
  readonly seatTeamName: string;
  /** 'team': the team his choices named; 'entry': the drawn entry seat. */
  readonly seatKind: 'team' | 'entry';
  readonly saveName: string;
  /** A sandbox world (D13.1.1): the player designer stays open after the world starts; never certified (N4). */
  readonly sandbox: boolean;
  readonly coach: career.coach.CreatedCoach;
  /** Rebuilds this start exactly (the history and the coach are pure functions of it): stored in the save. */
  readonly recipe: CareerRecipe;
  /**
   * The lowest play-calling chairs held for his first job (world turnover first-job.ts), staffs he knows first.
   * He is placed in the world with his background (place-user.ts) and holds no job until an offer he accepts.
   * Empty when his choices named a first job. Optional: starts saved before it have none.
   */
  readonly firstJobChairs?: readonly { readonly seatId: number; readonly teamId: number }[];
  /** The chosen history's games for the save's film catalogue (written once, when the save is made). Never stored in the save header. */
  readonly historyFilm?: readonly CatalogueGame[];
}

/** The world choice, rerun count and coach choices a career save rebuilds its start from. */
export interface CareerRecipe {
  readonly choice: WorldChoice;
  readonly rerun: number;
  readonly choices: career.coach.CreationChoices;
  /**
   * The world hash the start had. A rebuild that lands on another world is refused (`rebuildMismatch`)
   * instead of opening a different career. Missing in saves made before it was recorded.
   */
  readonly worldHash?: string;
  /** Started as a sandbox world (D13.1.1). Missing in saves made before the switch: not sandbox. */
  readonly sandbox?: boolean;
}

/**
 * Null when a rebuilt start is the career the recipe was saved from, else why not. The history is a pure
 * function of its seed and its game port, so a mismatch means the rebuild ran under a different game port
 * (resolver) or a different build of the game than the one that started the career.
 */
export function rebuildMismatch(recipe: CareerRecipe, rebuilt: CareerStart): string | null {
  if (recipe.worldHash === undefined || recipe.worldHash === rebuilt.worldHash) return null;
  return `the rebuilt world (${rebuilt.worldHash}) is not the one this career started in (${recipe.worldHash}); it was made by a different build or game engine setting`;
}

/**
 * Entry seat for a coach who starts with no team: one active program of his level, drawn from the world
 * seed and the coach seed (same world and coach, same seat). Null only when the level has no active team.
 */
export function entrySeatTeamId(w: loop.LiveWorld, level: 'pro' | 'college', careerStartYear: number, seedHex: string, coachSeed: number): number | null {
  const all = creationWorld(w, careerStartYear).teams.filter((t) => t.level === level).map((t) => t.id).sort((a, b) => a - b);
  if (all.length === 0) return null;
  const rng = engineCore.stream(engineCore.seedFromHex(seedHex), 'career.entry_seat', [coachSeed]);
  const u = rng.uniform();
  // Same draw over all teams as before (saves rebuilt from a recipe keep their seat); a team with no season to play (a lower subdivision) is replaced by a draw over the seatable ones.
  const first = all[Math.min(all.length - 1, Math.floor(u * all.length))]!;
  if (turnover.seatableTeam(w, first)) return first;
  const ok = all.filter((id) => turnover.seatableTeam(w, id));
  return ok.length === 0 ? null : ok[Math.min(ok.length - 1, Math.floor(u * ok.length))]!;
}

export type StartResult =
  | { readonly ok: true; readonly start: CareerStart; readonly world: loop.LiveWorld }
  | { readonly ok: false; readonly problems: readonly career.coach.CreationProblem[]; readonly notices: readonly career.coach.CreationNotice[] };

export interface StartOptions {
  /** Start a sandbox world (D13.1.1): the designer stays open; the career can never be certified. */
  readonly sandbox?: boolean;
}

/** Confirm (E1.7.1): refused while any check fails. The coach takes the next person id of the world. */
export function startCareer(d: Draft, choices: career.coach.CreationChoices, saveName: string, opts: StartOptions = {}): StartResult {
  const w = d.built.world;
  const rng = engineCore.stream(engineCore.seedFromHex(d.seedHex), 'career.coach_creation', [choices.seed]);
  const r = career.coach.createCoach(choices, creationWorld(w, d.choice.careerStartYear), coachRules(), { uniform: () => rng.uniform() }, w.nextIds['person'] ?? w.people.size + 1);
  if (!r.ok) return { ok: false, problems: r.problems, notices: r.notices };
  const named0 = r.coach.firstJob?.teamId ?? choices.firstTeamId;
  const named = named0 !== null && named0 !== undefined && turnover.seatableTeam(w, named0) ? named0 : null;
  const seatTeamId = named ?? entrySeatTeamId(w, r.coach.level, d.choice.careerStartYear, d.seedHex, choices.seed);
  if (seatTeamId === null) throw new Error(`no active ${r.coach.level} team for an entry seat`);
  // The history's hash (the rebuild check, `rebuildMismatch`), taken before he is placed in it.
  const worldHash = loop.worldHash(w);
  if (w.userPersonId !== null) throw new Error('startCareer: this draft world already has its user (start it once)');
  const placed = placeCareerUser(w, r.coach, d.seedHex, backgroundRules());
  const sandbox = opts.sandbox === true;
  if (sandbox) w.systemState.set(SANDBOX_WORLD_KEY, 1);
  return {
    ok: true, world: w,
    start: {
      setup: d.setup, baseSeedHex: d.choice.seedHex, rerun: d.rerun, seedHex: d.seedHex, seedStep: d.built.seedStep, worldCode: d.worldCode,
      worldHash, careerStartYear: d.choice.careerStartYear,
      level: r.coach.level, ruleSetId: RULE_SET_OF_LEVEL[r.coach.level],
      seatTeamId, seatTeamName: teamName(w, seatTeamId), seatKind: named === null ? 'entry' : 'team',
      saveName, sandbox, coach: r.coach, recipe: { choice: d.choice, rerun: d.rerun, choices, worldHash, ...(sandbox ? { sandbox } : {}) },
      firstJobChairs: placed.held, historyFilm: d.film,
    },
  };
}

// ---------- coach cards for the screen (app-ui reads app-services only) ----------

export type CreationChoices = career.coach.CreationChoices;
export type CreationValidation = career.coach.Validation;
/** Origin cards (S2.1.1) and archetype presets (E1.7.2), and how each fills the creation choices. */
export const coachCards = {
  origins: career.coach.ORIGINS.map((o) => ({ id: o.id, ageMin: o.ageMin, ageMax: o.ageMax, costKey: o.costKey })),
  presets: career.coach.PRESETS.map((p) => ({ id: p.id, start: p.start, level: p.level, age: p.age, patternKey: p.patternKey })),
  levels: career.coach.LEVELS,
  fromOrigin: (id: string, level: career.coach.Level, seed: number): CreationChoices => career.coach.choicesFromOrigin(id, level, seed),
  fromPreset: (id: string, seed: number, firstTeamId: number | null, openJobsOnly: boolean): CreationChoices => {
    const p = career.coach.PRESETS.find((x) => x.id === id);
    if (!p) throw new Error(`coach: unknown preset ${id}`);
    return career.coach.choicesFromPreset(p, seed, firstTeamId, openJobsOnly);
  },
  /** Starts that place the coach in a chosen team's job (E1.6.2). */
  needsFirstTeam: (c: CreationChoices): boolean => c.start === 'coordinator' || c.start === 'head_coach',
};
