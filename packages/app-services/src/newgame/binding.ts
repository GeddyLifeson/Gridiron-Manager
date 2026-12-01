// One draft of the past, bound like the master data run (packages/world/test/loop/tools/master-history.ts):
// the real game for every game, the changing-league schedule, team founding and folding, lost clubs,
// leaving and death, the Hall of Fame, the yearly cohorts, development, coach turnover and roster moves, plus the
// living world and recruiting a career runs. Steps whose owning system is not built yet stay unbound and are
// listed on the review screen; nothing is faked.
// Today's rules for the whole span (Marlon 2026-11-26: "the rules have always been the rules").
import { compliance, contracts, generation, health, loop, news, people, portal, recruiting, records, season, turnover } from '@gm/world';
import { calendar, medical } from '@gm/league';
import { world as worldContent } from '@gm/football-content';
import { worldLogInput } from './event-types.ts';
import { appWorldContent, type AppWorldContent, type Level } from './content.ts';
import { resolveCutdown, type CutdownOrders, type CutdownResult, type CutdownVoice } from '../play/cutdown.ts';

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
  /** The week's games as one batch (a worker pool, parallel.ts); when given it plays the games instead of `games`. */
  readonly gamesBatch?: loop.GameBatchPort;
  /** The season point's development years as one batch (a worker pool, parallel.ts). */
  readonly developBatch?: turnover.TurnoverBinding['developBatch'];
}

/** Parts for `loop.draftHistory`: a fresh world from the setup and every built system bound to it. */
export function bindDraft(setupOf: (seedHex: string) => generation.SetupRecord, opts: BindingOptions = {}): (seedHex: string, seedStep: number) => DraftParts {
  const app = opts.content ?? appWorldContent();
  const { content, names } = app;
  const games = opts.games ?? season.historyGamePort({ resolver: 'reference' });
  return (seedHex, seedStep) => {
    const setup = setupOf(seedHex);
    const world = loop.createWorld({
      setup, content, names, hometown: app.hometown, seedStep, ...worldLogInput(),
      foundingCurves: generation.defaultFoundingCurves(), lostClubs: { fraction: 1 },
    });
    // Every world system runs in the played past, as in a career (Marlon 2026-11-30: none left out): the
    // living world (health, statistics, notability, labels, memory, ties, needs, culture, compliance, news,
    // the transfer portal and off-ladder staff). Off-screen recruiting (T4) stays a career-only step for now:
    // it more than doubles each history season (measured 2026-11-30, about 2.6x on the small world).
    const { systems, schedule } = bindSystems(world, {
      games, content: app, livingWorld: true,
      ...(opts.gamesBatch ? { gamesBatch: opts.gamesBatch } : {}), ...(opts.developBatch ? { developBatch: opts.developBatch } : {}),
      unboundReason: 'new game history: owning system not built yet' });
    return { world, systems, plan: { seasons: setup.historySeasons, schedule, ...(opts.onSeason ? { onSeason: opts.onSeason } : {}) } };
  };
}

export interface SystemsOptions {
  readonly games: loop.GamePort;
  /** The week's games as one batch (a worker pool); plays the games instead of `games` when given. */
  readonly gamesBatch?: loop.GameBatchPort;
  /** Development years as one batch (a worker pool); the same blocks as in place (turnover/development.ts). */
  readonly developBatch?: turnover.TurnoverBinding['developBatch'];
  readonly content?: AppWorldContent;
  /**
   * Off-screen recruiting (T4) in the `moves` slot, wired as world/recruiting README says. Off for the
   * history drafts, so the new-game past and the baked master run keep their hashes; on for a career.
   */
  readonly recruiting?: boolean;
  /** The user's own program in the recruiting week (a college career): left out of the AI programs, his queued acts taken. */
  readonly recruitingUser?: (world: loop.LiveWorld) => recruiting.UserRecruiting | undefined;
  /** The user's draft board and signing list for his club (a career's offseason desk), read by the front office. */
  readonly rosterUser?: (world: loop.LiveWorld) => turnover.UserBoards | null | undefined;
  /**
   * The rest of the living world (wiring audit item 2): statistics, notability and labels (X3, X4, X2.2.2),
   * memory, ties, needs and culture (X5 to X9), compliance (L8.2.5) and news routing (X12.2.1). On for a
   * career; off for the history drafts, which keep the master run's steps. Health (D11) rides with it: the
   * injuries the week's games report open league.medical cases that each club's own medical people run. The transfer portal (T6)
   * wraps the coach and roster cycle.
   */
  readonly livingWorld?: boolean;
  /**
   * The user's cutdown orders on his own club (M6.4, L5.2.1 final say on the roster). Read when the roster
   * cycle cuts that club down; absent or for another club, the general manager's board stands.
   */
  readonly cutdownUser?: (world: loop.LiveWorld) => UserCutdown | undefined;
  /** Wraps the schedule (a career takes the seat's competition out and feeds its played games instead). */
  readonly schedule?: (base: loop.SchedulePort) => loop.SchedulePort;
  readonly unboundReason?: string;
  /** Calibration only: the front office's keep-terms readings (turnover AK-06). */
  readonly keepProbe?: (row: turnover.KeepProbe) => void;
  /** E4.2.2 monthly relationship term (turnover `RelationshipPort`): a career binds its relationship store. */
  readonly relationship?: turnover.RelationshipPort;
  /** The staff work record for the S4.3.2 boss reviews of assistants (a career binds the staff work week's). */
  readonly workRecord?: turnover.WorkRecordPort;
}

export interface UserCutdown {
  readonly orders: CutdownOrders;
  readonly voice: Omit<CutdownVoice, 'seed' | 'season'>;
  /** Told what was kept and how each request went (the cutdown report, M6.4.3). */
  readonly onResolved?: (result: CutdownResult) => void;
}

/** The general manager's cutdown with the user's orders laid over it on the user's club (M6 "Who decides"). */
export function withUserCutdown(policy: turnover.RosterPolicy, user: (world: loop.LiveWorld) => UserCutdown | undefined): turnover.RosterPolicy {
  return {
    ...policy,
    cutdown(pc, teamId, roster, limit, minByPosition) {
      const gmKeep = policy.cutdown?.(pc, teamId, roster, limit, minByPosition) ?? null;
      const u = user(pc.world);
      if (!u || u.orders.teamId !== teamId) return gmKeep;
      const r = resolveCutdown(
        { roster, limit, minByPosition, positionOf: (id) => pc.world.people.get(id)?.playing?.position ?? '', gmKeep },
        u.orders, { ...u.voice, seed: pc.world.seed, season: pc.season },
      );
      u.onResolved?.(r);
      return r.keep;
    },
  };
}

export interface BoundSystems { readonly systems: loop.WorldSystems; readonly schedule: loop.SchedulePort; readonly binding: turnover.TurnoverBinding; readonly contracts: contracts.ContractsBinding }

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
  const gmPolicy = turnover.gmPolicy({ contracts: cb, ...(opts.rosterUser ? { user: opts.rosterUser } : {}), ...(opts.keepProbe ? { probe: opts.keepProbe } : {}) });
  const binding: turnover.TurnoverBinding = { ...(opts.developBatch ? { developBatch: opts.developBatch } : {}), content, rule, policy: opts.cutdownUser ? withUserCutdown(gmPolicy, opts.cutdownUser) : gmPolicy, ...(opts.workRecord ? { workRecord: opts.workRecord } : {}), ...(opts.relationship ? { relationship: opts.relationship } : {}) };
  const rb: recruiting.RecruitingBinding | null = opts.recruiting
    ? { turnover: binding, calendarFiles: calendar.CALENDAR_FILES, policy: () => recruiting.gmRecruitingPolicy(), stateOfLocation: stateOfLocation(content), ...(opts.recruitingUser ? { user: opts.recruitingUser } : {}) }
    : null;
  const rosterBinding: turnover.TurnoverBinding = rb ? { ...binding, policy: recruiting.lettersPolicy(binding.policy) } : binding;
  const roster = rb ? recruiting.movesWithRecruiting(rb, turnover.rosterMovesStep(rosterBinding)) : turnover.rosterMovesStep(rosterBinding);
  // The camp stop (world loop/preseason.ts): the cut to 53 after camp, with the year's contracts opened after it.
  const camp = contracts.contractsStep(cb, turnover.rosterCampStep(rosterBinding));
  // Coaching changes run before the roster cycle (C4 order), and contracts open after the year's draft and
  // signings are on rosters (C6, C8.3.1; today's rules throughout, MO-02): contractsStep(cb, movesStep(tb, roster))
  // as world/contracts/step.ts documents. The coach half fires, hires and seats staff (E4, S6), and moves the
  // user's applications and staff searches (userJobsPass, userStaffPass), as the master run binds it.
  // In a career the transfer portal (T6) wraps the coach and roster cycle, inside contracts: the last cycle
  // closes before it, the new one opens after it (seeing this pass's coaching changes), and its market runs
  // each week (world/portal README). Off for the history drafts, which keep the master run's steps.
  // Off-ladder staff (strength, clinicians, analytics, general managers, bosses) turn over in a living world only
  // (OL-04): history drafts keep the master run's fixed behaviour.
  const pb: portal.PortalBinding = { turnover: binding, calendarFiles: calendar.CALENDAR_FILES };
  const coachesAndRoster = turnover.movesStep(binding, roster, opts.livingWorld ? { offLadder: { names } } : {});
  const moves = contracts.contractsStep(cb, opts.livingWorld ? portal.movesWithPortal(pb, coachesAndRoster) : coachesAndRoster);
  const living = opts.livingWorld ? {
    health: health.healthStep(healthBinding(app)),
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
    lifecycle: loop.lifecycleStep({ content, names, hometown: app.hometown, built: world }),
    // Camp injuries before each season's first games, in a living world whose health step is bound (world/health camp.ts).
    games: loop.gamesStepBatch(schedule, opts.gamesBatch ?? loop.batchOf(games), opts.livingWorld ? { beforeGames: health.campDraw(healthBinding(app)) } : {}),
    leaving: loop.leavingStep(),
    compaction: loop.slimStep(),
    hall: loop.hallStep({ halls: loop.defaultHalls({ pro: 'pro', college: 'college' }, lookup.pro('standings.tie_win_value') ?? 0.5) }),
    cohorts: loop.cohortStep({
      scale: (w) => {
        const alive = w.teams.filter((t) => loop.isActive(w, t.id));
        const pro = alive.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').length;
        return { topCollegeTeams: alive.length - pro, draftedCount: pro * (lookup.pro(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: turnover.coachEntrants(w), retiredWouldBeCoaches: 0 };
      },
      names, positionMix: content.levels.pro.rosterMix, homeRegion: app.homeState, hometown: app.hometown, kinds: ['recruit_class', 'college_walk_on', 'pro_entry_pool', 'coach_staff_entry'],
      ...(rb ? { recruitLeadYears: recruiting.param('cohort.leadYears') } : {}),
    }),
    development: turnover.developmentStep(binding),
    moves,
    camp,
    ...living,
  }, opts.unboundReason ?? 'owning system not built yet');
  return { systems, schedule, binding, contracts: cb };
}

/** State code of each reference location (recruiting program regions read it; area pieces are state codes). */
export function stateOfLocation(content: generation.WorldContent): ReadonlyMap<string, string> {
  return new Map(content.locations.filter((l) => l.state).map((l) => [l.id, l.state!]));
}

let catalogue: medical.Catalogue | null = null;

/**
 * The D11 health step's binding for an app world: the injury catalogue from football-content and each
 * level's medical rules from its league-rules file (every medical.* key is a fact-backed rule value; a key
 * missing there would fall back to world/health FALLBACK_RULES, which `medicalFallbacks` reports).
 */
export function healthBinding(app: AppWorldContent = appWorldContent()): health.HealthBinding {
  catalogue ??= medical.catalogueFrom(worldContent.INJURY_CATALOGUE_ROWS as Parameters<typeof medical.catalogueFrom>[0]);
  const rules = { pro: health.medicalRulesFrom('pro', app.leagueValue.pro).rules, college: health.medicalRulesFrom('college', app.leagueValue.college).rules };
  return { catalogue, rules: (lvl) => rules[lvl], levelOfTeam: (w, id) => turnover.levelOfTeam(w, id) as 'pro' | 'college' };
}

/** The medical rule keys a level reads from the fallback table instead of its league-rules file (empty when all are sourced). */
export function medicalFallbacks(app: AppWorldContent = appWorldContent()): Readonly<Record<Level, readonly string[]>> {
  return { pro: health.medicalRulesFrom('pro', app.leagueValue.pro).fallbackKeys, college: health.medicalRulesFrom('college', app.leagueValue.college).fallbackKeys };
}
