// The repo's own world content, bound once for the app (the same binding the world tests and the master
// data run use, from the exported files instead of paths). Nothing here is typed by hand: league numbers
// come from the league-rules files and the rule sets, names and places from football-content.
import { world as worldContent } from '@gm/football-content';
import { cohorts } from '@gm/people';
import { league as leagueRules, ruleSetValues } from '@gm/rules-data';
import { schedule } from '@gm/league';
import { generation } from '@gm/world';

export type Level = 'pro' | 'college';

export interface AppWorldContent {
  readonly content: generation.WorldContent;
  readonly names: generation.PersonNameSource;
  /** State code a newcomer grew up in, drawn by the G-18 hometowns shares (recruiting area pieces are state codes). */
  readonly homeState: (s: import('@gm/schema').RandomStream) => string;
  /** Town a person grew up in, inside his state (G-18 hometowns; "City, ST", or null for the table's tail). */
  readonly hometown: generation.HometownSource;
  /** League rules, then the rule set, then the schedule module's games-per-club row (as the fixtures do). */
  readonly lookup: Readonly<Record<Level, generation.RuleLookup>>;
  /** Names of the league-rules keys of each level (the contracts module reads the minimum salary bands from them). */
  readonly leagueKeys: Readonly<Record<Level, readonly string[]>>;
  /** Season year of the league-rules files every league year reads (MO-02: today's rules throughout). */
  readonly rulesYear: number;
  /** Every league-rules value of a level by key, switches and options too (the medical rules read them, D11.3.1). */
  readonly leagueValue: Readonly<Record<Level, (key: string) => number | string | boolean | undefined>>;
}

const RULE_SET_OF: Readonly<Record<Level, string>> = { pro: 'pro_2026', college: 'college_2026' };
const LEAGUE_RULES_OF: Readonly<Record<Level, string>> = { pro: 'pro_league_2026', college: 'college_league_2026' };

function lookupFor(level: Level, seasonGames: number | undefined): generation.RuleLookup {
  const league = leagueRules.leagueNumbers(level);
  const rules = new Map<string, number>();
  for (const v of ruleSetValues(RULE_SET_OF[level])) if (typeof v.value === 'number') rules.set(v.key, v.value);
  return (k) => league.get(k) ?? rules.get(k) ?? (k === 'schedule.regular_season_games' ? seasonGames : undefined);
}

let cached: AppWorldContent | null = null;

/** Built on first use and kept: the content is immutable for the life of the app. */
export function appWorldContent(): AppWorldContent {
  if (cached) return cached;
  const cfg = schedule.DEFAULT_CONFIG;
  const pro = lookupFor('pro', cfg.pro.structure.gamesPerClub);
  const college = lookupFor('college', cfg.college.gamesByLevel.college_top);
  const raw = worldContent.RAW_WORLD_CONTENT as unknown as generation.RawContent;
  const content = generation.defaultContent(raw, {
    pro: generation.levelNumbers(pro), college: generation.levelNumbers(college),
    recruitTrackedPerSignee: cohorts.param('recruitTrackedPerSignee'), seasonGamesByLevelId: cfg.college.gamesByLevel,
  });
  const proRules = leagueRules.resolveLeagueRules(LEAGUE_RULES_OF.pro);
  const collegeRules = leagueRules.resolveLeagueRules(LEAGUE_RULES_OF.college);
  const leagueKeys = { pro: proRules.keys(), college: collegeRules.keys() };
  cached = {
    content, names: generation.makeNameSource(raw), homeState: generation.makeHomeStateSource(raw), hometown: generation.makeHometownSource(raw), lookup: { pro, college }, leagueKeys, rulesYear: proRules.seasonYear,
    leagueValue: { pro: proRules.lookup, college: collegeRules.lookup },
  };
  return cached;
}
