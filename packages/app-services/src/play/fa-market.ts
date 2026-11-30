// The free agent market of the offseason window (C8.1.1, C8.2.1, C8.3.1, C8.3.2, C6.4.3, M5; thread "Run a live
// draft and real free agent market"). The window runs in the real order of the league year:
//   1. tags: the franchise and transition tag window (CBA Art. 10; F-league-0011, F-league-0012, F-league-0044);
//   2. negotiating: the two days before the league year when clubs may talk terms with other clubs' players'
//      agents but sign nobody (F-league-0042, F-league-0043; C8.2.1 rule 1);
//   3. open: the league year has begun; agreements post (C8.2.1 rule 3) and the world's moves step signs the rest.
// For his own expiring players the user tags, tenders (restricted and exclusive rights, CBA Art. 8 and 9), re-signs
// or lets walk; every other club's free agent shows his rights and his agent's asking price (C8.3.1, the sourced
// OverTheCap pay scale through world contracts) and is negotiated with offer by offer. What he settles reaches
// the world through turnover `UserBoards.keep` and `.agreements`. Decisions FM-01 to FM-08 in DECISIONS.md.
import type { RuleSet } from '@gm/schema';
import { stream } from '@gm/engine-core';
import { cap, market } from '@gm/league';
import { contracts, money, turnover, type loop } from '@gm/world';
import { liveParam } from './live-market-params.ts';

export type MarketPhase = 'tags' | 'negotiating' | 'open';
const PHASES: readonly MarketPhase[] = ['tags', 'negotiating', 'open'];

/** A deal's terms in the market's words: salary per year (cents), years, and fully guaranteed years first. */
export interface Terms { readonly apyCents: number; readonly years: number; readonly guaranteedYears: number }

/** The user's own expiring player and what keeping him costs (C8.1.1, Art. 10). */
export interface OwnExpiring {
  readonly personId: number;
  readonly position: string;
  readonly accruedSeasons: number;
  readonly cls: market.FaClass;
  /** One-year salary of each tender he may get, by level; empty when his class takes no tender. */
  readonly tenders: Readonly<Partial<Record<market.TenderLevel, number>>>;
  /** One-year tag salaries (C6.4.3 rules 3 to 5), null when the league has no tags. */
  readonly tags: { readonly franchise: number; readonly franchiseExclusive: number; readonly transition: number } | null;
  /** His agent's asking line for a new deal (C8.3.1). */
  readonly ask: Terms;
  readonly kept: turnover.KeptPlayer | null;
}

/** Another club's player, or a player already free, as the market shows him (public facts and his agent's ask). */
export interface MarketPlayer {
  readonly personId: number;
  readonly position: string;
  readonly age: number;
  /** 'free' once his club let him go; 'pending' while his old club still decides (it may keep him, C8.1.1). */
  readonly status: 'free' | 'pending';
  readonly fromTeamId: number | null;
  readonly cls: market.FaClass;
  readonly ask: Terms;
  readonly talk: Talk | null;
}

/** One negotiation with a player's agent (C8.3.2). */
export interface Talk {
  readonly personId: number;
  readonly rounds: number;
  readonly ask: Terms;
  readonly lastOffer: Terms | null;
  readonly status: 'open' | 'agreed' | 'waiting' | 'backed_out' | 'signed';
  readonly agreed: Terms | null;
}

export type OfferReply =
  | { readonly ok: true; readonly reply: 'agree'; readonly terms: Terms }
  | { readonly ok: true; readonly reply: 'counter'; readonly ask: Terms }
  | { readonly ok: true; readonly reply: 'wait'; readonly reason: string }
  | { readonly ok: false; readonly rule: string; readonly message: string; readonly fix: string };

export interface FaMarketSave {
  readonly version: 1;
  readonly season: number;
  readonly phase: MarketPhase;
  readonly kept: readonly turnover.KeptPlayer[];
  readonly talks: readonly Talk[];
  /** Players the user's club reached before the window opened (C11.6.2): breakable acts, recorded, never refused. */
  readonly earlyContacts: readonly number[];
  /** Tag figures the league published each year, by position (C6.4.3: the cap percentage average needs five years). */
  readonly tagHistory: readonly { readonly leagueYear: number; readonly position: string; readonly franchiseCents: number; readonly transitionCents: number; readonly capCents: number }[];
  /** OS-03: other clubs' offer sheets on the user's tendered restricted players, and his answers (null: not yet). Older saves have none. */
  readonly sheets?: readonly SheetState[];
}

/** OS-03, Art. 9 s.3: an offer sheet another club signed with one of the user's tendered players. */
export interface SheetState { readonly sheet: turnover.TenderedRfa & { readonly bid: turnover.OfferSheetBid }; readonly matched: boolean | null }

export interface MarketCtx {
  readonly world: loop.LiveWorld;
  readonly binding: turnover.TurnoverBinding;
  readonly contracts: contracts.ContractsBinding;
  readonly teamId: number;
}

const refuse = (rule: string, message: string, fix: string) => ({ ok: false as const, rule, message, fix });

function rulesOf(c: MarketCtx): RuleSet { return contracts.ruleSetFor(c.contracts, 'pro'); }
// Art. 9 s.2(b)(iv) (AK-05): tender amounts after the last sourced table follow the world cap, as the AI clubs' do.
function marketRulesOf(c: MarketCtx): market.MarketRules {
  const capAt = money.capFromRules(c.contracts.rule, c.contracts.rulesYear);
  const y = c.world.date.seasonYear;
  return market.marketRules(rulesOf(c), y, (t) => (capAt(c.world, c.teamId, y) ?? 1) / (capAt(c.world, c.teamId, t) ?? 1));
}
function capOf(c: MarketCtx): number { return money.capFromRules(c.contracts.rule, c.contracts.rulesYear)(c.world, c.teamId, c.world.date.seasonYear) ?? 0; }

/** The contract a player's last deal ended with, if the world holds it. */
function lastContract(c: MarketCtx, personId: number): contracts.PlayerContract | null {
  const own = contracts.contractsOf(c.world).active.filter((k) => k.personId === personId).sort((a, b) => contracts.lastYear(b) - contracts.lastYear(a));
  return own[0] ?? null;
}

function expiring(c: MarketCtx, personId: number): market.ExpiringPlayer {
  const p = c.world.people.get(personId)?.playing;
  const k = lastContract(c, personId);
  const last = k ? contracts.lastYear(k) : c.world.date.seasonYear - 1;
  const p5 = k ? contracts.salaryIn(k, last) : 0;
  return {
    personId, priorClubId: k?.teamId ?? c.teamId, accruedSeasons: p?.eligibility.pro.accruedSeasons ?? 0, creditedSeasons: p?.eligibility.pro.creditedSeasons ?? 0,
    // FM-03: the world keeps no draft round on the person; an original-round tender reads as undrafted (no pick back).
    draftRound: null, priorParagraph5Cents: p5, priorYearSalaryCents: p5, expiringIsRookieContract: k?.terms.form === 'rookie',
  };
}

/** C8.3.1: the agent's asking line, the market price with today's suitors and the time factor (world contracts). */
export function askOf(c: MarketCtx, personId: number): Terms {
  const w = c.world;
  const person = w.people.get(personId);
  const position = person?.playing?.position ?? '';
  const grades = turnover.gradeContext(w, turnover.rosteredSet(w));
  const peers = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').flatMap((t) => (w.rosters.get(t.id) ?? []).filter((id) => w.people.get(id)?.playing?.position === position));
  const pct = contracts.publicPercentiles(w, grades, [...new Set([...peers, personId])]).get(personId) ?? 0.5;
  const suitors = contracts.suitorsAt(w, c.contracts, grades, personId, c.teamId);
  const rules = rulesOf(c);
  const minimum = cap.minimumSalary(rules, c.contracts.rulesYear, person?.playing?.eligibility.pro.creditedSeasons ?? 0);
  const line = contracts.marketPrice({
    position, percentile: pct, suitors, age: person ? turnover.ageIn(person, w.date.seasonYear) : 0,
    primeEndAge: turnover.ageCurve().primeEndAge(position), capCents: capOf(c), minimumCents: minimum, time: c.contracts.marketTime?.(w.date.seasonYear) ?? 1,
  });
  const years = Math.max(1, line.years);
  return { apyCents: Math.max(minimum, line.apyCents.mid), years, guaranteedYears: Math.min(years, Math.round(years * line.guaranteeShare)) };
}

/** Salaries at a position in the new league year, best first (C6.4.3: the tag averages). */
function salariesAt(c: MarketCtx, position: string): number[] {
  const year = c.world.date.seasonYear;
  return contracts.contractsOf(c.world).active
    .filter((k) => contracts.lastYear(k) >= year && c.world.people.get(k.personId)?.playing?.position === position)
    .map((k) => contracts.salaryIn(k, year)).sort((a, b) => b - a);
}

export class FreeAgentMarket {
  private season = -1;
  private phaseNow: MarketPhase = 'tags';
  private keptBy = new Map<number, turnover.KeptPlayer>();
  private talkBy = new Map<number, Talk>();
  private early = new Set<number>();
  private history: FaMarketSave['tagHistory'][number][] = [];
  private sheetBy = new Map<number, SheetState>();

  static restore(s: FaMarketSave): FreeAgentMarket {
    if (s.version !== 1) throw new Error(`fa market: save version ${String(s.version)} is not supported`);
    const m = new FreeAgentMarket();
    m.season = s.season;
    m.phaseNow = s.phase;
    m.keptBy = new Map(s.kept.map((k) => [k.personId, k]));
    m.talkBy = new Map(s.talks.map((t) => [t.personId, t]));
    m.early = new Set(s.earlyContacts);
    m.history = [...s.tagHistory];
    m.sheetBy = new Map((s.sheets ?? []).map((x) => [x.sheet.personId, x]));
    return m;
  }

  save(): FaMarketSave {
    return {
      version: 1, season: this.season, phase: this.phaseNow, kept: [...this.keptBy.values()].sort((a, b) => a.personId - b.personId),
      talks: [...this.talkBy.values()].sort((a, b) => a.personId - b.personId), earlyContacts: [...this.early].sort((a, b) => a - b), tagHistory: [...this.history],
      ...(this.sheetBy.size > 0 ? { sheets: [...this.sheetBy.values()].sort((a, b) => a.sheet.personId - b.sheet.personId) } : {}),
    };
  }

  /** A new league year starts the market over (tag history is kept). */
  private forYear(season: number): void {
    if (season === this.season) return;
    this.season = season;
    this.phaseNow = 'tags';
    this.keptBy.clear();
    this.talkBy.clear();
    this.early.clear();
    this.sheetBy.clear();
  }

  phase(c: MarketCtx): MarketPhase { this.forYear(c.world.date.seasonYear); return this.phaseNow; }

  /** The user's club's expiring players this league year (C8.1.1). */
  ownExpiring(c: MarketCtx): OwnExpiring[] {
    this.forYear(c.world.date.seasonYear);
    const mr = marketRulesOf(c);
    const rules = rulesOf(c);
    return turnover.pendingFreeAgents(c.world, c.binding).filter((p) => p.teamId === c.teamId).map(({ personId }) => {
      const x = expiring(c, personId);
      const cls = market.freeAgentClass(x.accruedSeasons, mr);
      const tenders: Partial<Record<market.TenderLevel, number>> = {};
      if (cls === 'exclusive_rights') tenders.erfa = market.tenderSalary('erfa', x, mr, rules);
      if (cls === 'restricted' && mr.tenders) for (const lv of market.RFA_LEVELS) tenders[lv] = market.tenderSalary(lv, x, mr, rules);
      const position = c.world.people.get(personId)?.playing?.position ?? '';
      return { personId, position, accruedSeasons: x.accruedSeasons, cls, tenders, tags: this.tagSalaries(c, position, x.priorYearSalaryCents), ask: askOf(c, personId), kept: this.keptBy.get(personId) ?? null };
    });
  }

  /**
   * C6.4.3 rules 3 to 5. FM-02: the cap percentage average needs the five prior years' tags; until the career has
   * recorded five, the current top-N average at the position stands in for it (the exclusive tag's own first term).
   */
  tagSalaries(c: MarketCtx, position: string, priorYearSalaryCents: number): OwnExpiring['tags'] {
    const rules = rulesOf(c);
    if (!rules.keys().includes('tag.franchise_top_n')) return null;
    const year = c.world.date.seasonYear;
    const sal = salariesAt(c, position);
    const capCents = capOf(c);
    const top5 = cap.averageOfRanks(sal, 1, rules.num('tag.franchise_top_n'));
    const top10 = cap.averageOfRanks(sal, 1, rules.num('tag.transition_top_n'));
    const hist = this.history.filter((h) => h.position === position);
    const n = rules.num('tag.cap_average_years');
    const enough = hist.filter((h) => h.leagueYear < year && h.leagueYear >= year - n).length === n;
    const floor = Math.round((priorYearSalaryCents * rules.num('tag.prior_salary_pct')) / 100);
    const input = {
      upcomingLeagueYear: year, upcomingCapCents: capCents, priorYearSalaryCents,
      franchiseHistory: hist.map((h) => ({ leagueYear: h.leagueYear, tagCents: h.franchiseCents, capCents: h.capCents })),
      transitionHistory: hist.map((h) => ({ leagueYear: h.leagueYear, tagCents: h.transitionCents, capCents: h.capCents })),
    };
    const franchise = enough ? cap.nonExclusiveFranchiseTender(input, rules) : Math.max(top5, floor);
    const transition = enough ? cap.transitionTender(input, rules) : Math.max(top10, floor);
    return { franchise, franchiseExclusive: Math.max(top5, franchise), transition };
  }

  /** C6.4.3: records this year's published tag figures for every position (call once per league year). */
  recordTagYear(c: MarketCtx): void {
    const year = c.world.date.seasonYear;
    if (this.history.some((h) => h.leagueYear === year)) return;
    const rules = rulesOf(c);
    if (!rules.keys().includes('tag.franchise_top_n')) return;
    const positions = [...new Set([...c.world.people.values()].map((p) => p.playing?.position).filter((x): x is string => !!x))].sort();
    for (const position of positions) {
      const sal = salariesAt(c, position);
      if (sal.length === 0) continue;
      this.history.push({ leagueYear: year, position, franchiseCents: cap.averageOfRanks(sal, 1, rules.num('tag.franchise_top_n')), transitionCents: cap.averageOfRanks(sal, 1, rules.num('tag.transition_top_n')), capCents: capOf(c) });
    }
  }

  /** C6.4.3 rules 1 and 2: one franchise or transition tag per club per year, only inside the tag window. */
  tag(c: MarketCtx, personId: number, kind: 'franchise' | 'franchise_exclusive' | 'transition'): { ok: true; kept: turnover.KeptPlayer } | ReturnType<typeof refuse> {
    const own = this.ownExpiring(c).find((o) => o.personId === personId);
    if (!own) return refuse('C6.4.3', 'only your own player whose contract is ending can be tagged', 'pick one of your expiring players');
    if (!own.tags) return refuse('C6.4.3', 'this league has no tags', 'tender or re-sign him');
    const used = [...this.keptBy.values()].filter((k) => k.how === 'franchise' || k.how === 'franchise_exclusive' || k.how === 'transition' ? k.personId !== personId : false).length;
    const rules = rulesOf(c);
    const lyDay = 0;
    const r = cap.checkTag({ kind: kind === 'franchise' ? 'franchise_nonexclusive' : kind, day: this.phaseNow === 'tags' ? lyDay - rules.num('tag.window_closes_days_before') : lyDay, leagueYearStartDay: lyDay, tagsUsed: used }, rules);
    if (!r.ok) return refuse('C6.4.3', r.reason, used > 0 ? 'take the other tag off first' : 'tags are set before the negotiating window opens');
    const salary = kind === 'franchise' ? own.tags.franchise : kind === 'franchise_exclusive' ? own.tags.franchiseExclusive : own.tags.transition;
    const kept: turnover.KeptPlayer = { personId, how: kind, apyCents: salary, years: 1, guaranteedYears: 1 };
    this.keptBy.set(personId, kept);
    return { ok: true, kept };
  }

  /** C8.1.1 rule 2: a restricted tender at a level, or an exclusive rights tender. Due before the league year opens. */
  tender(c: MarketCtx, personId: number, level: market.TenderLevel): { ok: true; kept: turnover.KeptPlayer } | ReturnType<typeof refuse> {
    if (this.phase(c) === 'open') return refuse('C8.1.1', 'tenders are due before the league year begins', 'tender in the tag window or the negotiating window');
    const own = this.ownExpiring(c).find((o) => o.personId === personId);
    const salary = own?.tenders[level];
    if (!own || salary === undefined) return refuse('C8.1.1', `that tender does not fit a ${own?.cls ?? 'non-expiring'} player`, own?.cls === 'unrestricted' ? 'tag or re-sign an unrestricted player' : 'choose a level his class allows');
    // C8.1.1 rule 4: the pick a level yields if he leaves on an offer sheet (FM-03: no draft round, so the original-round level yields none).
    const compRound = level === 'first_round' || level === 'first_round_waived' ? 1 : level === 'second_round' ? 2 : null;
    const kept: turnover.KeptPlayer = level === 'erfa' ? { personId, how: 'erfa_tender', apyCents: salary, years: 1, guaranteedYears: 0 } : { personId, how: 'rfa_tender', apyCents: salary, years: 1, guaranteedYears: 0, compRound };
    this.keptBy.set(personId, kept);
    return { ok: true, kept };
  }

  /** Takes a tag or tender off, or lets an agreed re-signing go (the player walks when the market opens). */
  release(c: MarketCtx, personId: number): void { this.forYear(c.world.date.seasonYear); this.keptBy.delete(personId); }

  /** The market: free agents and other clubs' pending free agents, with their rights and asks (C8.1.1, C8.3.1). */
  players(c: MarketCtx): MarketPlayer[] {
    this.forYear(c.world.date.seasonYear);
    const mr = marketRulesOf(c);
    const pending = turnover.pendingFreeAgents(c.world, c.binding).filter((p) => p.teamId !== c.teamId);
    const free = turnover.freeAgentPreview(c.world);
    const row = (personId: number, status: MarketPlayer['status'], from: number | null): MarketPlayer => {
      const person = c.world.people.get(personId);
      const x = expiring(c, personId);
      return {
        personId, position: person?.playing?.position ?? '', age: person ? turnover.ageIn(person, c.world.date.seasonYear) : 0, status, fromTeamId: from,
        cls: status === 'free' ? 'free' : market.freeAgentClass(x.accruedSeasons, mr), ask: this.talkBy.get(personId)?.ask ?? askOf(c, personId), talk: this.talkBy.get(personId) ?? null,
      };
    };
    return [...free.map((id) => row(id, 'free', null)), ...pending.map((p) => row(p.personId, 'pending', p.teamId))];
  }

  /** Cap room for the new league year after the contracts that run on, what the user kept and what he agreed. */
  capRoom(c: MarketCtx): number {
    const year = c.world.date.seasonYear;
    const committed = contracts.contractsOf(c.world).active.filter((k) => k.teamId === c.teamId && contracts.lastYear(k) >= year).reduce((s, k) => s + contracts.salaryIn(k, year), 0);
    // OS-03: a matched offer sheet keeps him at the sheet's salary, not the tender's.
    const kept = [...this.keptBy.values()].reduce((s, k) => s + (this.sheetBy.get(k.personId)?.matched === true ? this.sheetBy.get(k.personId)!.sheet.bid.apyCents : k.apyCents), 0);
    const agreed = [...this.talkBy.values()].filter((t) => t.status === 'agreed' && t.agreed).reduce((s, t) => s + t.agreed!.apyCents, 0);
    return capOf(c) - committed - kept - agreed;
  }

  /**
   * C8.3.2 (FM-04): an offer to a player's agent. Own players any time before the market opens; other clubs'
   * players from the negotiating window on (earlier contact is recorded as a breakable act, C11.6.2). The agent
   * agrees when the money and guarantees meet his floor; otherwise he counters, giving a share of the gap each
   * round, and after his last round waits for the market. The cap is checked on every offer (Art. 13 s.2).
   */
  offer(c: MarketCtx, personId: number, terms: Terms): OfferReply {
    const phase = this.phase(c);
    const ownIds = new Set(turnover.pendingFreeAgents(c.world, c.binding).filter((p) => p.teamId === c.teamId).map((p) => p.personId));
    const isOwn = ownIds.has(personId);
    const known = isOwn || this.players(c).some((p) => p.personId === personId);
    if (!known) return refuse('C8.2.1', 'he is not on the market', 'offer a free agent or one of your expiring players');
    const years = Math.round(terms.years);
    if (years < 1 || years > market.P.maxContractYears) return refuse('C8.3.1', `contracts run 1 to ${market.P.maxContractYears} years`, 'change the length');
    const t: Terms = { apyCents: Math.round(terms.apyCents), years, guaranteedYears: Math.max(0, Math.min(years, Math.round(terms.guaranteedYears))) };
    const minimum = cap.minimumSalary(rulesOf(c), c.contracts.rulesYear, c.world.people.get(personId)?.playing?.eligibility.pro.creditedSeasons ?? 0);
    if (t.apyCents < minimum) return refuse('C6.4.1', 'that is below his league minimum salary', `offer at least ${minimum} cents a year`);
    const prior = this.talkBy.get(personId);
    const room = this.capRoom(c) + (prior?.status === 'agreed' && prior.agreed ? prior.agreed.apyCents : 0) + (this.keptBy.get(personId)?.apyCents ?? 0);
    if (t.apyCents > room) return refuse('C6.2.1', 'that salary would put the club over the cap', 'clear room or offer less');
    if (!isOwn && phase === 'tags') this.early.add(personId);
    if (prior && (prior.status === 'waiting' || prior.status === 'backed_out') && phase !== 'open') return { ok: true, reply: 'wait', reason: 'his agent will hear offers again when the league year opens' };
    const ask = prior?.ask ?? askOf(c, personId);
    const floor = askOf(c, personId);
    // FM-04: his floor is the low end of the market line's money; guarantees within the tolerance.
    const floorApy = Math.round(floor.apyCents * (1 - liveParam('fa_market.concession_per_round')));
    const guaranteeOk = (x: Terms) => x.guaranteedYears / x.years >= floor.guaranteedYears / floor.years - liveParam('fa_market.floor_guarantee_tolerance');
    const rounds = (prior?.rounds ?? 0) + 1;
    if (t.apyCents >= ask.apyCents && guaranteeOk(t)) {
      this.talkBy.set(personId, { personId, rounds, ask, lastOffer: t, status: 'agreed', agreed: t });
      if (isOwn) this.keptBy.set(personId, { personId, how: 're_signed', ...t });
      return { ok: true, reply: 'agree', terms: t };
    }
    if (rounds >= liveParam('fa_market.max_rounds')) {
      this.talkBy.set(personId, { personId, rounds, ask, lastOffer: t, status: 'waiting', agreed: null });
      return { ok: true, reply: 'wait', reason: 'his agent will test the market' };
    }
    const give = liveParam('fa_market.concession_per_round');
    const next: Terms = {
      apyCents: Math.max(floorApy, Math.round(ask.apyCents - (ask.apyCents - Math.max(t.apyCents, floorApy)) * give)),
      years: ask.years,
      guaranteedYears: ask.guaranteedYears,
    };
    this.talkBy.set(personId, { personId, rounds, ask: next, lastOffer: t, status: 'open', agreed: null });
    return { ok: true, reply: 'counter', ask: next };
  }

  /**
   * Moves the window to its next stage. Opening the league year posts the agreements (C8.2.1 rule 3): a player
   * may still back out (league market `backoutChance`), drawn per player from the world seed.
   */
  advance(c: MarketCtx): MarketPhase {
    const i = PHASES.indexOf(this.phase(c));
    if (i >= PHASES.length - 1) return this.phaseNow;
    this.phaseNow = PHASES[i + 1]!;
    if (this.phaseNow === 'negotiating') this.recordTagYear(c);
    if (this.phaseNow === 'open') {
      // OS-03, Art. 9 s.3: other clubs may now sign offer sheets with the user's tendered restricted players.
      const tendered = [...this.keptBy.values()].filter((k) => k.how === 'rfa_tender')
        .map((k) => ({ personId: k.personId, priorClubId: c.teamId, tenderCents: k.apyCents, compRound: k.compRound ?? null }));
      for (const sheet of turnover.offerSheetPreview(c.world, c.binding, c.teamId, tendered)) this.sheetBy.set(sheet.personId, { sheet, matched: null });
      for (const t of [...this.talkBy.values()]) {
        if (t.status === 'waiting') this.talkBy.set(t.personId, { ...t, status: 'open', rounds: 0 });
        if (t.status !== 'agreed' || this.keptBy.has(t.personId)) continue;
        const draw = stream(c.world.seed, 'app.fa_market.backout', [c.world.date.seasonYear, t.personId]).uniform();
        if (draw < market.P.backoutChance) this.talkBy.set(t.personId, { ...t, status: 'backed_out', agreed: null });
      }
    }
    return this.phaseNow;
  }

  /** OS-03: offer sheets other clubs signed with the user's tendered players, with his answers so far. */
  offerSheets(c: MarketCtx): SheetState[] { this.forYear(c.world.date.seasonYear); return [...this.sheetBy.values()].sort((a, b) => a.sheet.personId - b.sheet.personId); }

  /**
   * OS-03, Art. 9 s.3: the user matches an offer sheet (the player stays at its terms, which must fit under the cap)
   * or lets him go (he joins the new club and the user's club takes the tender's pick). A sheet left unanswered
   * when the market closes is not matched: the right of first refusal lapses (Art. 9 s.3).
   */
  answerSheet(c: MarketCtx, personId: number, match: boolean): { ok: true } | ReturnType<typeof refuse> {
    this.forYear(c.world.date.seasonYear);
    const s = this.sheetBy.get(personId);
    if (!s) return refuse('C8.1.1', 'no club has signed an offer sheet with him', 'answer a sheet listed on the screen');
    if (match) {
      const room = this.capRoom(c) + (s.matched === true ? s.sheet.bid.apyCents : s.sheet.tenderCents);
      if (s.sheet.bid.apyCents > room) return refuse('C6.2.1', 'matching would put the club over the cap', 'clear room or let him go for the pick');
    }
    this.sheetBy.set(personId, { ...s, matched: match });
    return { ok: true };
  }

  /** Breakable acts the club committed (C11.6.2): contact with other clubs' players before the window. */
  get earlyContacts(): readonly number[] { return [...this.early]; }

  /** What the world's moves step reads (turnover `UserBoards.keep`, `.agreements`), or nothing before any act. */
  boards(season: number): Pick<turnover.UserBoards, 'keep' | 'agreements' | 'offerSheets'> {
    if (season !== this.season) return {};
    const keep = [...this.keptBy.values()].sort((a, b) => a.personId - b.personId);
    const agreements = [...this.talkBy.values()].filter((t) => t.status === 'agreed' && t.agreed && !this.keptBy.has(t.personId))
      .map((t) => ({ personId: t.personId, ...t.agreed! })).sort((a, b) => a.personId - b.personId);
    const offerSheets = [...this.sheetBy.values()].filter((x) => this.keptBy.get(x.sheet.personId)?.how === 'rfa_tender')
      .map((x) => ({ ...x.sheet, matched: x.matched === true })).sort((a, b) => a.personId - b.personId);
    return { ...(keep.length > 0 ? { keep } : {}), ...(agreements.length > 0 ? { agreements } : {}), ...(offerSheets.length > 0 ? { offerSheets } : {}) };
  }
}
