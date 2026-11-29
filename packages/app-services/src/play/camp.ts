// M6.1 training camp for the user's club in a career. The head coach owns the camp plan in every power
// arrangement (M6 "Who decides"). The staff's starting calendar (M6.1.1 rule 5) is checked against the
// level's camp work rules read by key from its league-rules file (C11.2.2; pro values from CBA Articles 23
// and 35). Every camp limit is breakable (C11.2.1): the planner warns and allows, and a kept breach becomes
// a `work_rules_practice` compliance row for L8.2.5 detection, as it does for AI clubs.
import { personnel } from '@gm/league';
import { league as leagueRules } from '@gm/rules-data';
import type { RuleSet } from '@gm/schema';

export type CampLevel = 'pro' | 'college';

const LEAGUE_RULES_OF: Readonly<Record<CampLevel, string>> = { pro: 'pro_league_2026', college: 'college_league_2026' };

/** The level's league rules as a RuleSet, so `personnel.campRules` turns on exactly the groups whose keys the file holds. */
export function campRuleSet(level: CampLevel): RuleSet {
  const r = leagueRules.resolveLeagueRules(LEAGUE_RULES_OF[level]);
  return { id: r.id, level: level as RuleSet['level'], seasonYear: r.seasonYear, num: (k) => r.num(k), bool: (k) => r.bool(k), opt: (k) => r.opt(k), keys: () => r.keys() };
}

export interface CampPlanView {
  readonly level: CampLevel;
  readonly plan: personnel.CampPlan;
  readonly counters: { readonly padded: number; readonly currentRun: number; readonly daysOff: number };
  /** Every rule the plan breaks, one per rule and day (the planner shows them and still allows the plan). */
  readonly warnings: readonly personnel.CampViolation[];
  /** Rule keys the check read: what the level's file holds of the camp rules. */
  readonly keysRead: readonly string[];
}

/** Checks a camp plan (the staff's calendar by default) against the level's camp rules. */
export function campPlanView(level: CampLevel, plan: personnel.CampPlan = personnel.staffCalendar()): CampPlanView {
  const rules = personnel.campRules(campRuleSet(level));
  const { warnings } = personnel.keepViolations(personnel.checkCampPlan(plan, rules), () => false);
  return { level, plan, counters: personnel.campCounters(plan), warnings, keysRead: rules.keysRead };
}

/** The compliance rows of a plan the user keeps despite its warnings (L8.2.5 `work_rules_practice`). */
export function keptCampBreaches(view: CampPlanView): readonly personnel.KeptViolation[] {
  return personnel.keepViolations(view.warnings, () => true).rows;
}
