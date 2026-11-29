// One draft of the past, bound like the master data run (packages/world/test/loop/tools/master-history.ts):
// the real game for every game, the changing-league schedule, team founding and folding, lost clubs,
// leaving and death, the Hall of Fame, the yearly cohorts, development, coach turnover and roster moves. Steps whose
// owning system is not built yet stay unbound and are listed on the review screen; nothing is faked.
// Today's rules for the whole span (Marlon 2026-11-26: "the rules have always been the rules").
import { compliance, contracts, generation, health, loop, news, people, recruiting, records, season, turnover } from '@gm/world';
import { calendar, medical } from '@gm/league';
import { world as worldContent } from '@gm/football-content';
import { worldLogInput } from './event-types.ts';
import { appWorldContent, type AppWorldContent, type Level } from './content.ts';

export interface DraftSetupInput {
  readonly seedHex: string;
  readonly size: generation.SizePreset;
  readonly historySeasons: number;
  readonly careerStartYear: number;
}

export interface DraftParts { readonly world: loop.LiveWorld; readonly systems: loop.WorldSystems; readonly plan: loop.HistoryPlan }

/** The frozen setup record of a draft (X10.1.1). No difficulty, modifier or outcome field exists. */
export function draftSetup(i: DraftSetupInput): generation.SetupRecord {
  return generation.createSetup({
    seedHex: i.seedHex, size: i.size, historySeasons: i.historySeasons, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: generation.firstSeasonFor(i.careerStartYear, i.historySeasons),
  });
}

export interface BindingOptions {
  /** The game port. The real game unless a caller passes another real-engine port (a worker pool). */
  readonly games?: loop.GamePort;
  readonly onSeason?: loop.HistoryPlan['onSeason'];
  readonly content?: AppWorldContent;
}

/** Parts for `loop.draftHistory`: a fresh world from the setup and every built system bound to it. */
export function bindDraft(setupOf: (seedHex: string) => generation.SetupRecord, opts: BindingOptions = {}): (seedHex: string, seedStep: number) => DraftParts {
  const app = opts.content ?? appWorldContent();
  const { content, names } = app;
  const games = opts.games ?? season.historyGamePort();
  return (seedHex, seedStep) => {
    const setup = setupOf(seedHex);
    const world = loop.createWorld({
      setup, content, names, seedStep, ...worldLogInput(),
      foundingCurves: generation.defaultFoundingCurves(), lostClubs: { fraction: 1 },
    });
    const { systems, schedule } = bindSystems(world, { games, content: app, unboundReason: 'new game history: owning system not built yet' });
    return { world, systems, plan: { seasons: setup.historySeasons, schedule, ...(opts.onSeason ? { onSeason: opts.onSeason } : {}) } };
  };
}

export interface SystemsOptions {
  readonly games: loop.GamePort;
  readonly content?: AppWorldContent;
  /**
   * Off-screen recruiting (T4) in the `moves` slot, wired as world/recruiting README says. Off for the
   * history drafts, so the new-game past and the baked master run keep their hashes; on for a career.
   */
  readonly recruiting?: boolean;
  /** The user's own program in the recruiting week (a college career): left out of the AI programs, his queued acts taken. */
  readonly recruitingUser?: (world: loop.LiveWorld) => recruiting.UserRecruiting | undefined;
  /**
   * The rest of the living world (wiring audit item 2): statistics, notability and labels (X3, X4, X2.2.2),
   * memory, ties, needs and culture (X5 to X9), compliance (L8.2.5) and news routing (X12.2.1). On for a
   * career; off for the history drafts, which keep the master run's steps. Health (D11) is `health`.
   */
  readonly livingWorld?: boolean;
  /** Wraps the schedule (a career takes the seat's competition out and feeds its played games instead). */
  readonly schedule?: (base: loop.SchedulePort) => loop.SchedulePort;
  readonly unboundReason?: string;
  /**
   * D11 off-screen health (world/health): injuries the games report open cases, and cases heal by the day. On for
   * careers; off for the new-game history, whose games report none (placeholder rosters) and whose hash stays put.
   */
  readonly health?: boolean;
}

export interface BoundSystems { readonly systems: loop.WorldSystems; readonly schedule: loop.SchedulePort; readonly binding: turnover.TurnoverBinding }

/** Every built system bound to an existing world: the draft binding, and the career's after its start. */
export function bindSystems(world: loop.LiveWorld, opts: SystemsOptions): BoundSystems {
  const app = opts.content ?? appWorldContent();
  const { content, names, lookup } = app;
  const games = opts.games;
  const base = loop.historySchedule({
    regularGames: (c) => content.seasonGamesByLevelId?.[c.name] ?? content.levels[c.level as Level].seasonGames,
    postseasonField: (c) => lookup[c.level as Level]('playoff.field_size'),
  });
  const schedule = opts.schedule ? opts.schedule(base) : base;
  const rule: turnover.RuleRead = (lvl, k) => lookup[lvl as Level](k);
  // The contracts binding: the front office reads costs, dead money and the going rate through it (C6.4.1).
  const cb: contracts.ContractsBinding = { rule, keys: (lvl) => app.leagueKeys[lvl as Level], rulesYear: app.rulesYear };
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy({ contracts: cb }) };
  const rb: recruiting.RecruitingBinding | null = opts.recruiting
    ? { turnover: binding, calendarFiles: calendar.CALENDAR_FILES, policy: () => recruiting.gmRecruitingPolicy(), ...(opts.recruitingUser ? { user: opts.recruitingUser } : {}) }
    : null;
  const roster = rb
    ? recruiting.movesWithRecruiting(rb, turnover.rosterMovesStep({ ...binding, policy: recruiting.lettersPolicy(binding.policy) }))
    : turnover.rosterMovesStep(binding);
  // Coaching changes run before the roster cycle (C4 order), and contracts open after the year's draft and
  // signings are on rosters (C6, C8.3.1; today's rules throughout, MO-02): contractsStep(cb, movesStep(tb, roster))
  // as world/contracts/step.ts documents. The coach half fires, hires and seats staff (E4, S6), and moves the
  // user's applications and staff searches (userJobsPass, userStaffPass), as the master run binds it.
  // The transfer portal (portal.movesWithPortal, T6) stays unbound: on a small world it costs about 100 s a
  // season of the week loop (living-world-timing tool, 2026-11-29), more than every other step together.
  // It is bound once it is fast enough for a played week.
  const moves = contracts.contractsStep(cb, turnover.movesStep(binding, roster));
  const living = opts.livingWorld ? {
    statistics: records.statisticsStep({ schedule }),
    notability: records.notabilityStep(),
    labels: records.labelsStep(),
    // X9 goal ids: the league-rules content owes each level's own postseason goals (C2, T3); until then the
    // two level-free ids the people module's tests use. Labels only: no rule value reads them.
    ...people.peopleSteps({ turnover: binding, goals: () => ({ cut: 'postseason', top: 'top_fifth' }) }),
    // CO-03: one compliance rule set for the whole world.
    compliance: compliance.complianceStep(compliance.complianceBindingFrom(binding, 'pro')),
    news: news.newsStep({ edges: news.edgesFromTies }),
  } : {};
  const systems = loop.systemsFrom({
    lifecycle: loop.lifecycleStep({ content, names, built: world }),
    games: loop.gamesStep(schedule, games),
    leaving: loop.leavingStep(),
    compaction: loop.slimStep(),
    hall: loop.hallStep({ halls: loop.defaultHalls({ pro: 'pro', college: 'college' }, lookup.pro('standings.tie_win_value') ?? 0.5) }),
    cohorts: loop.cohortStep({
      scale: (w) => {
        const alive = w.teams.filter((t) => loop.isActive(w, t.id));
        const pro = alive.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').length;
        return { topCollegeTeams: alive.length - pro, draftedCount: pro * (lookup.pro(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: turnover.coachEntrants(w), retiredWouldBeCoaches: 0 };
      },
      names, positionMix: content.levels.pro.rosterMix, homeRegion: () => 'region', kinds: ['recruit_class', 'college_walk_on', 'pro_entry_pool', 'coach_staff_entry'],
      ...(rb ? { recruitLeadYears: recruiting.param('cohort.leadYears') } : {}),
    }),
    development: turnover.developmentStep(binding),
    moves,
    ...living,
    ...(opts.health ? { health: health.healthStep(healthBinding(lookup)) } : {}),
  }, opts.unboundReason ?? 'owning system not built yet');
  return { systems, schedule, binding };
}

/**
 * The health step's binding from the app's league rules: the D11.2.1 catalogue, and the medical rules from the
 * `medical.*` keys where the rules file has them (the G-33 fallback values otherwise, world/health `medicalRulesFrom`).
 */
export function healthBinding(lookup: Readonly<Record<Level, generation.RuleLookup>>): health.HealthBinding {
  const rules = { pro: health.medicalRulesFrom('pro', (k) => lookup.pro(k)).rules, college: health.medicalRulesFrom('college', (k) => lookup.college(k)).rules };
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    catalogue: medical.catalogueFrom(worldContent.INJURY_CATALOGUE_ROWS as any),
    rules: (lvl) => rules[lvl], levelOfTeam: (w, id) => turnover.levelOfTeam(w, id) as 'pro' | 'college',
  };
}
