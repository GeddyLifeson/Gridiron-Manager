// The real game as the season runner and the app play it (R1.2.2): the game flow (WP-06) driven by the
// reference resolver (WP-08), the officiating facade (WP-02 to WP-05), the statistics module (WP-07) and the
// chart caller (WP-13, coach-ai chart). Moved here from headless real-game so the browser app and the
// headless tools build the same game from the same parameter files; headless re-exports these names.
// Nothing here is a fake: every number comes from a rule set or a parameter file. The teams are neutral
// placeholder rosters (every attribute at one value) until the person generator (G-17) and the depth chart
// feed real ones; they hold no real people.
import {
  ATTRIBUTE_IDS, NEUTRAL_ENVIRONMENT,
  type GameDeps, type GameInput, type ParamFile, type ParamTable, type RuleSet, type Side, type SimPlayer, type SimTeam,
} from '@gm/schema';
import { DMATH, ball, carrier, contest, field, foulsInjuries, kinematics, perception, playerAi, presnap, qb, seedFromHex, stream, streamSource, tickResolver } from '@gm/engine-core';
import { lang } from '@gm/football-lang';
import { environment, flow, stats } from '@gm/engine-game';
import * as officiating from '@gm/officiating';
import { resolver } from '@gm/resolver-reference';
import { full } from '@gm/football-content';
import { resolveRuleSet } from '@gm/rules-data';
import { generator } from '@gm/people';
import * as chart from './chart/index.ts';
import { UNIT_JERSEYS, createStarterContentPort, type StarterContentOptions } from './tick-content.ts';
import type { SeasonPorts, StatLine } from './types.ts';

/** Every parameter file of the modules a phase 1 game runs. A name defined twice is an error. */
export const ENGINE_PARAM_FILES: readonly ParamFile[] = [
  officiating.clock.PARAMS, officiating.series.PARAMS, officiating.scrimmage.PARAMS, officiating.fouls.PARAMS,
  officiating.crew.PARAMS, officiating.replay.PARAMS, officiating.kick.PARAMS, officiating.restart.PARAMS,
  officiating.overtime.PARAMS, resolver.PARAMS, flow.PARAMS, stats.PARAMS, chart.PARAMS,
];

/**
 * Every parameter file the tick path reads (J1 to J10): field, kinematics, perception, pre-snap, player AI,
 * ball, contest, quarterback, tick resolver (with the kick look and its trigger read), ball carrier, fouls and
 * injuries, and the rule language. Integrator-owned: a module that adds a parameter file lists it here.
 */
export const TICK_PARAM_FILES: readonly ParamFile[] = [
  field.PARAMS, kinematics.PARAMS, perception.PARAMS, presnap.PARAMS, playerAi.PARAMS, ball.PARAMS, contest.PARAMS,
  qb.PARAMS, tickResolver.PARAMS, carrier.PARAMS, foulsInjuries.PARAMS, ...lang.PARAM_FILES,
  // J12.6.1 and J12.8.1: the crowd on each play (tick content) and the gate venue.
  environment.PARAMS,
];

/** The game modules' files and the tick path's together: what a game with the tick resolver reads. */
export const ALL_ENGINE_PARAM_FILES: readonly ParamFile[] = [...ENGINE_PARAM_FILES, ...TICK_PARAM_FILES];

/** The merged table for the tick path (one name, one row; a duplicate or unknown override throws). */
export function tickParamTable(overrides: Readonly<Record<string, number>> = {}): ParamTable {
  return engineParamTable(ALL_ENGINE_PARAM_FILES, overrides);
}

export function engineParamTable(files: readonly ParamFile[] = ENGINE_PARAM_FILES, overrides: Readonly<Record<string, number>> = {}): ParamTable {
  const map = new Map<string, number>();
  for (const f of files) for (const p of f.params) {
    if (map.has(p.name)) throw new Error(`parameter ${p.name} is defined twice (second time in ${f.module})`);
    map.set(p.name, p.value);
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (!map.has(k)) throw new Error(`unknown parameter ${k}`);
    map.set(k, v);
  }
  return {
    version: files.map((f) => `${f.module}@${f.version}`).join(','),
    has: (name) => map.has(name),
    num(name) {
      const v = map.get(name);
      if (v === undefined) throw new Error(`unknown parameter ${name}`);
      return v;
    },
  };
}

const UNITS = ['offense', 'defense', 'kick', 'return'] as const;
const PER_UNIT = 11;

/**
 * Profile position of each placeholder unit slot, in the tick content's slot order (OFFENSE_ROLES ... RETURN_ROLES): the
 * position whose generated body a `bodies: 'profile'` placeholder slot takes.
 */
export const PLACEHOLDER_SLOT_PROFILE: Readonly<Record<(typeof UNITS)[number], readonly generator.ProfilePosition[]>> = {
  offense: ['OT', 'IOL', 'IOL', 'IOL', 'OT', 'QB', 'RB', 'WR', 'WR', 'TE', 'WR'],
  defense: ['EDGE', 'DT', 'DT', 'EDGE', 'LB', 'LB', 'LB', 'CB', 'CB', 'S', 'S'],
  kick: ['LS', 'IOL', 'IOL', 'OT', 'OT', 'TE', 'TE', 'LB', 'LB', 'P', 'K'],
  return: ['LB', 'LB', 'LB', 'TE', 'TE', 'RB', 'CB', 'CB', 'WR', 'RB', 'RB'],
};

/**
 * Body of a placeholder slot. 'profile' (default since margins pass 22): the slot's
 * position mean from the generator's combine profiles (D13.2.2), ten split = forty / the generator's split ratio, so
 * placeholder rosters move like the generated people the world plays with. At college level (`level` 'college') a slot
 * takes the FBS body of its position instead (generator COLLEGE_BODIES, college bodies pass). 'flat': every man 74 in, 220 lb, 4.6 forty,
 * 1.6 ten split (the old default; kept for probes).
 */
export type PlaceholderBodies = 'flat' | 'profile';
/** Competition level of a placeholder roster's bodies (a rule set's level). A level listed in LEVEL_BODIES takes its own bodies. */
export type PlaceholderLevel = string;
/** Position bodies by level where the level has its own source; any other level keeps the pro profile means. */
export const LEVEL_BODIES: Readonly<Record<string, Readonly<Partial<Record<generator.ProfilePosition, generator.CollegeBody>>>>> = {
  college: generator.COLLEGE_BODIES,
};
function slotBody(unit: (typeof UNITS)[number], i: number, bodies: PlaceholderBodies, level: PlaceholderLevel = 'pro'): { heightIn: number; weightLb: number; fortyS: number; tenSplitS: number } {
  if (bodies === 'flat') return { heightIn: 74, weightLb: 220, fortyS: 4.6, tenSplitS: 1.6 };
  const pos = PLACEHOLDER_SLOT_PROFILE[unit][i]!;
  const pr = generator.proProfile(pos);
  const col = LEVEL_BODIES[level]?.[pos];
  const forty = Math.round((col?.fortyS ?? pr.mean('fortyS')) * 100) / 100;
  const heightIn = Math.round((col?.heightIn ?? pr.mean('heightIn')) * 10) / 10;
  const weightLb = Math.round(col?.weightLb ?? pr.mean('weightLb'));
  return { heightIn, weightLb, fortyS: forty, tenSplitS: Math.round((forty / generator.param('splitRatio')) * 100) / 100 };
}

/** PLACEHOLDER roster: four units of eleven, every grade at `iss`. Not real people, not generated people. */
export function placeholderTeam(side: Side, iss: number, jerseys?: Readonly<Record<string, readonly number[]>>, bodies: PlaceholderBodies = 'profile', level: PlaceholderLevel = 'pro'): SimTeam {
  const base = (side + 1) * 1000;
  const players: SimPlayer[] = [];
  const depth: Record<string, number[]> = {};
  UNITS.forEach((unit, u) => {
    depth[unit] = [];
    for (let i = 1; i <= PER_UNIT; i++) {
      const playerId = base + u * 100 + i;
      const attributes: Record<string, number> = {};
      // `decision_risk` is a tendency (D4.5.1: 50 is neither careful nor bold), not a grade, so it does not follow the level.
      for (const a of ATTRIBUTE_IDS) attributes[a] = a === 'decision_risk' ? 50 : iss;
      const b = slotBody(unit, i - 1, bodies, level);
      players.push({
        playerId, position: unit, jersey: jerseys?.[unit]?.[i - 1] ?? (u * PER_UNIT + i) % 100, heightIn: b.heightIn, weightLb: b.weightLb, ageYears: 25, attributes,
        tests: { fortyS: b.fortyS, tenSplitS: b.tenSplitS, threeConeS: null, shuttleS: null, verticalIn: null, broadIn: null, changeOfDirectionZ: 0 },
        gameDay: { freshness: 1, freshnessLongTerm: 1, conditioning: 50, playingHurt: [], knowledge: {}, snapsThisGame: 0, requiredAbsenceDowns: 0, ejected: false, unavailable: false },
      });
      depth[unit]!.push(playerId);
    }
  });
  return { teamId: side + 1, side, players, depth, teamDiscipline: { defCoverage: 1, postPlay: 1 } };
}

export interface RealGameCore {
  readonly rules: RuleSet;
  readonly params: ParamTable;
  readonly resolverId: RealResolver;
  input(gameIndex: number, seedHex: string): GameInput;
  /** The game's dependencies; `seat.extraPlays` lets the tick engine run plays the seat drew (G-90). */
  deps(input: GameInput, seat?: SeatPlays, books?: GameBooks): GameDeps;
  /** A whole game; `books` gives each side its staff's own book (the level starter book where null or left out). */
  simulate(input: GameInput, books?: GameBooks): ReturnType<typeof flow.simulateGame>;
}

/**
 * Each side's game book, home (side 0) first: the team's offensive caller's book for offense menus and its defensive
 * caller's for defense (world turnover/books.ts `teamBook`). Only the tick engine reads a book.
 */
export type GameBooks = readonly [full.StarterBook | null, full.StarterBook | null];

/** Plays the seat drew in the play designer, by content id (tick-content `StarterContentOptions.extraPlays`). */
export interface SeatPlays { readonly extraPlays?: StarterContentOptions['extraPlays'] }

/** The tick resolver on all three real modules (no stand-ins) over the starter content port. */
export function createRealTickResolver(site: environment.Site = 'home', seat: SeatPlays = {}): ReturnType<typeof tickResolver.createTickResolver> {
  const content = createStarterContentPort(seat.extraPlays ? { site, extraPlays: seat.extraPlays } : { site });
  return tickResolver.createTickResolver({ content, plugs: tickResolver.availablePlugs() });
}

/** Which play resolver a real game runs: the tick engine (J1, the default) or the reference resolver (WP-08). */
export type RealResolver = 'tick' | 'reference';
export const DEFAULT_REAL_RESOLVER: RealResolver = 'tick';

/**
 * Skill of the gate's placeholder rosters by competition level. `iss` is a team's starter skill on the scale
 * where pro starters are 50 (every attribute of the placeholder roster); `teamSd` the spread of that level
 * between teams. With a spread, each game draws both teams' levels from its own `gate.roster_level` stream,
 * so a batch plays a range of mismatches the way a real season does.
 *
 * `census` is the D13.4.1 metric 3 census of the G-17 generator: the mean primary-technique skill of a team's
 * 22 starters. Pro starters measure 52.9 (sd 1.3 between teams), which checks the method against the scale.
 * College is the top division of a founded standard world (scripts/talent-census.ts, two seeds), where each
 * program's tiers follow its strength (founding `programStrength`, fitted to 247Sports 2025 blue-chip counts by
 * roster rank, research/tuning/talent-spread.md): starters 19.6 ISS below pro starters (33.1 against 52.7),
 * team sd 3.9 to 4.0. The second division sits at 26.0, sd 1.2. The shape is 2 of 3; the fit is an Assumption.
 * Before program strength every school drew one tier mix and the sd was 1.6 (sampling only).
 *
 * `gate` is what the gate plays today: college plays its census level (30.4), with the team spread held at
 * 1.6. Each one-man skill term is read against the men across from it (tick/opposition.ts,
 * research/tuning/level-opposition.md), so equal rosters play about the same game at any level and the level
 * no longer needs the interim 50. Measured on that change over 40 games, same seeds: 12 of 48 gate rows pass at
 * 30.4 against 7 at 50 (plans/calibration/tick-probe/college/on-325/).
 *
 * The gate keeps 1.6, not the census 4.0, because the engine answers a skill point with about twice the real
 * margin: 54 v 46 college gives +37.6 (4.7 points per ISS), 52 v 48 pro +22.6 (5.6), 40 games each, while the
 * real rating sd (9.2 college, T12.2.1; about 4.0 per pro team, derived) over the census spreads needs about
 * 2.3 and 2.9. At 4.0 today the mean margin is 22.0 and the home margin sd 28.1. Move `gate.teamSd` to the
 * census value when skill response comes down (equal teams also score about 36 points each, real 22).
 */
export interface RosterLevel { readonly iss: number; readonly teamSd: number }
export const GATE_ROSTER_LEVEL: Readonly<Record<string, { readonly gate: RosterLevel; readonly census: RosterLevel }>> = {
  pro: { gate: { iss: 50, teamSd: 0 }, census: { iss: 50, teamSd: 0 } },
  college: { gate: { iss: 30.4, teamSd: 1.6 }, census: { iss: 30.4, teamSd: 4.0 } },
};

export interface RealGameOptions {
  /** One skill level for both teams (every attribute), in place of the level's census value and spread. */
  readonly iss?: number;
  /** Team-to-team spread of the roster level, in place of the level's value (0: equal teams). */
  readonly teamSd?: number;
  /** Play the level's census roster skill and spread instead of the gate's current value (GATE_ROSTER_LEVEL). */
  readonly census?: boolean;
  readonly paramOverrides?: Readonly<Record<string, number>>;
  /** Default `tick`: every snap through the tick resolver on all three real modules and the starter content port. */
  readonly resolver?: RealResolver;
  /** Default true on the tick engine: call from the level's starter book. False runs the one-play-per-kind defaults. */
  readonly book?: boolean;
  /**
   * Venue crowd `noiseBase` (J12.6.1). Default on the tick engine: the level's gate value (`environment.gate.noiseBase*`),
   * so calibration games carry the home edge through its mechanisms; 0 is the empty-stadium test (J12.8.1 acceptance 2).
   * The reference resolver reads no crowd and keeps the neutral snapshot.
   */
  readonly noiseBase?: number;
  /** Home venue (default) or neutral site (no venue term, no familiarity). */
  readonly site?: environment.Site;
}

/** The real game for a rule set: inputs, dependencies (both sides on the chart caller) and a whole-game run. */
export function createRealGameCore(ruleSetId: string, opts: RealGameOptions = {}): RealGameCore {
  const rules = resolveRuleSet(ruleSetId);
  const resolverId = opts.resolver ?? DEFAULT_REAL_RESOLVER;
  const tick = resolverId === 'tick';
  const params = engineParamTable(tick ? ALL_ENGINE_PARAM_FILES : ENGINE_PARAM_FILES, opts.paramOverrides);
  // One tick resolver per game: it keeps its stage modules and compiled assignments between plays (P6.3.1),
  // and a new game starts from a new one, so no state crosses from one game to the next and a game plays
  // the same whatever this runner played before it (J13.3.2: the week pool hands games out in any order).
  const jerseys = tick ? UNIT_JERSEYS : undefined;
  const geometry = field.fieldGeometry(rules);
  const off = officiating.facade.createOfficiating();
  const regulationPeriods = rules.num('clock.periods');
  const levels = GATE_ROSTER_LEVEL[rules.level];
  const level = (opts.census ? levels?.census : levels?.gate) ?? { iss: 50, teamSd: 0 };
  const iss = opts.iss ?? level.iss;
  const teamSd = opts.teamSd ?? (opts.iss === undefined ? level.teamSd : 0);
  const teamIss = (gameIndex: number, seedHex: string): [number, number] => {
    if (teamSd <= 0) return [iss, iss];
    const s = stream(seedFromHex(seedHex), 'gate.roster_level', [gameIndex]);
    const one = (): number => Math.min(100, Math.max(0, Math.round((iss + teamSd * s.normal()) * 10) / 10));
    return [one(), one()];
  };
  // The callers read the chart through the same overrides as the parameter table, on top of the level's chart (CR-G87-5).
  const overrides = chart.chartOverrides(rules.level, opts.paramOverrides);
  // On the tick engine both staffs call from the level's starter book (G3), so every call kind has a real mix of
  // concepts under it. The reference resolver reads no content, so it runs without one (and its results do not move).
  const book = tick && (opts.book ?? true) ? full.starterBookFor(rules.level) : null;
  // The gate's venue (J12.8.1): the neutral indoor snapshot with the level's crowd. The weather stays neutral.
  const site = opts.site ?? 'home';
  const noiseBase = opts.noiseBase ?? (tick ? environment.gateNoiseBase(rules.level, params) : 0);
  const gameEnvironment = noiseBase === 0 ? NEUTRAL_ENVIRONMENT : { ...NEUTRAL_ENVIRONMENT, noiseBase };
  const bodyLevel: PlaceholderLevel = rules.level;
  const input = (gameIndex: number, seedHex: string): GameInput => {
    const [home, away] = teamIss(gameIndex, seedHex);
    return {
      gameId: gameIndex + 1, ruleSetId, gameType: 'regular',
      teams: [placeholderTeam(0, home, jerseys, 'profile', bodyLevel), placeholderTeam(1, away, jerseys, 'profile', bodyLevel)],
      crew: officiating.crew.neutralCrew(1), environment: gameEnvironment, seedHex, fidelityTier: 'B',
    };
  };
  const bookFor = (books: GameBooks | undefined, side: 0 | 1): full.StarterBook | null => (book === null ? null : books?.[side] ?? book);
  const deps = (inp: GameInput, seat?: SeatPlays, books?: GameBooks): GameDeps => ({
    rules, params, geometry, streams: streamSource(seedFromHex(inp.seedHex)), math: DMATH,
    resolver: tick ? createRealTickResolver(site, seat) : resolver.REFERENCE_RESOLVER, officiating: off,
    deciders: [
      chart.createChartCaller({ side: 0, geometry, roster: chart.depthRoster(inp.teams[0].depth), regulationPeriods, overrides, book: bookFor(books, 0) }),
      chart.createChartCaller({ side: 1, geometry, roster: chart.depthRoster(inp.teams[1].depth), regulationPeriods, overrides, book: bookFor(books, 1) }),
    ],
  });
  return { rules, params, resolverId, input, deps, simulate: (inp, books) => flow.simulateGame(inp, deps(inp, undefined, books)) };
}

export interface RealPortOptions {
  readonly ruleSetId: string;
  readonly paramOverrides?: Readonly<Record<string, number>>;
  /** Attribute level of a team's placeholder roster on the internal skill scale; the real game's default when left out. */
  readonly issOf?: (teamId: number) => number;
  readonly resolver?: RealResolver;
}

/** Season-wide player id of a placeholder roster slot: unique per team, stable across games. */
export function seasonPlayerId(teamId: number, enginePlayerId: number, slotsPerTeam: number): number {
  return teamId * slotsPerTeam + (enginePlayerId % slotsPerTeam);
}

const SLOTS = 1000;

/** The season's game input for a fixture: the real game's input with the fixture's phase and rosters. */
export function fixtureInput(game: RealGameCore, f: { gameId: number; phase: string; home: number; away: number }, seedHex: string, issOf?: (teamId: number) => number): GameInput {
  const base = game.input(f.gameId - 1, seedHex);
  return {
    ...base, gameType: f.phase === 'postseason' ? 'postseason' as const : 'regular' as const,
    ...(issOf ? { teams: [placeholderTeam(0, issOf(f.home), game.resolverId === 'tick' ? UNIT_JERSEYS : undefined, 'profile', game.rules.level), placeholderTeam(1, issOf(f.away), game.resolverId === 'tick' ? UNIT_JERSEYS : undefined, 'profile', game.rules.level)] as typeof base.teams } : {}),
  };
}

/** A finished game as the season runner records it: score, touchdowns of every kind, overtime, player lines. */
export function outcomeOf(
  game: RealGameCore, f: { gameId: number; home: number; away: number }, input: GameInput, res: ReturnType<typeof flow.simulateGame>,
  statsModule: ReturnType<typeof stats.createStatsModule> = stats.createStatsModule({ geometry: field.fieldGeometry(game.rules), params: game.params }),
  /**
   * Sides whose team is made of world people (gameday `worldTeam`): their engine ids are person ids and the lines
   * keep them. Other sides are placeholder rosters, mapped to season-wide slot ids (`seasonPlayerId`).
   */
  worldSides: readonly [boolean, boolean] = [false, false],
): ReturnType<SeasonPorts['playGame']> {
  const score = res.final.score;
  const finalEvent = [...res.events].reverse().find((e) => e.type === 'game_final');
  const tie = finalEvent && finalEvent.type === 'game_final' ? finalEvent.tie : score[0] === score[1];
  const stateHash = res.records.length ? res.records[res.records.length - 1]!.stateHash : '';
  const summary = statsModule.summary(res.records, res.drives, { score, tie, stateHash, ruleSetId: input.ruleSetId, seedHex: input.seedHex });
  // Touchdowns of every kind (C3.1.1 net-touchdowns step), from how each drive ended.
  const touchdowns: [number, number] = [0, 0];
  for (const d of res.drives) {
    if (d.result === 'touchdown') touchdowns[d.side]++;
    else if (d.result === 'opponent_touchdown') touchdowns[d.side === 0 ? 1 : 0]++;
  }
  const totals = new Map<string, StatLine>();
  const teamOf = [f.home, f.away] as const;
  for (const rec of res.records) for (const c of statsModule.credits(rec)) {
    if (c.playerId === null) continue;
    const teamId = teamOf[c.side]!;
    const playerId = worldSides[c.side] ? c.playerId : seasonPlayerId(teamId, c.playerId, SLOTS);
    const key = `${c.statId}|${playerId}`;
    totals.set(key, { playerId, teamId, statId: c.statId, value: (totals.get(key)?.value ?? 0) + c.value });
  }
  return { points: [score[0], score[1]], touchdowns, overtime: summary.overtime, stateHash, plays: res.records.length, lines: [...totals.values()] };
}

/** The season runner's game port backed by the real game: every fixture simulated whole. */
export function realGamePort(o: RealPortOptions): { game: RealGameCore; playGame: SeasonPorts['playGame'] } {
  const game = createRealGameCore(o.ruleSetId, { ...(o.paramOverrides ? { paramOverrides: o.paramOverrides } : {}), ...(o.resolver ? { resolver: o.resolver } : {}) });
  const statsModule = stats.createStatsModule({ geometry: field.fieldGeometry(game.rules), params: game.params });
  const playGame: SeasonPorts['playGame'] = (ctx) => {
    const input = fixtureInput(game, ctx.fixture, ctx.seedHex, o.issOf);
    return outcomeOf(game, ctx.fixture, input, game.simulate(input), statsModule);
  };
  return { game, playGame };
}
