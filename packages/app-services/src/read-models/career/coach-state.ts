// The coach's own files in the save (CR-CS-2): his contract, his money, his life, what he has done on the
// jobs market and his boss's hours expectation, kept under one system-state key (`career.coach`). The world's
// system state is truth-classed, saved one row per key and folded into the world hash, so no schema change is
// needed. Only the coach's own host reads it (self screens, P1.3.2).
//
// The state is made the first time his screens open and the contract is drafted again when he holds a new
// seat. Every draw comes from a keyed stream of the world seed (J13), so the same save gives the same file.
// Rulings and assumptions (each flagged where it is used, CS-1 to CS-8, README of this folder):
//   CS-1 starting student debt and monthly costs are 0 (Assumption: no source for E6.1.2 values yet).
//   CS-2 he starts single; life events add family (E8 household with no members).
//   CS-3 the boss's hours expectation is a flagged mid-range default until people carry an hours facet (MA-82).
//   CS-4 level prestige (E2.2.2, 0 to 100 per level) has no source in the save: every level weighs 0, so the
//        board's fit line reads by rung alone.
//   CS-5 an opening's reason is not on the vacant job row; it reads "left" until turnover records it.
//   CS-6 risk level 3 and a savings rate of 0 until he sets them (E6.6.2 gives no default).
//   CS-7 take-home for the projection is gross seat pay until the tax tables are wired (E6.2).
//   CS-8 his planned week: the boss's required hours over six days, sleep at the sleep need, home hours at
//        the E8 home target; the staff work week's tasks sit on their due days and the required hours are their
//        floor (SW-7, play/DECISIONS.md). The world does not run his weeks yet, so the history is empty.
import { contract, ladder, life, market, positions, wealth } from '@gm/career';
import type { StaffWorkState } from '../../play/staff-work-desk.ts';

/** System-state key of the staff work week (play/staff-work-desk.ts `STAFF_WORK_KEY`; a type-only import keeps the read model off the desk). */
const STAFF_WORK_KEY = 'career.staffWork';
import { stream } from '@gm/engine-core';
import type { JobRecord, PersonRecord, TeamRecord, WorldDate } from '@gm/schema';
import { money as wmoney, turnover, type loop } from '@gm/world';
import type { FinanceInput } from './finance.ts';
import type { LifeInput } from './life.ts';
import type { JobMarketInput } from './market.ts';
import { param } from './params.ts';
import { money as moneyText, t } from './text.ts';
import { jobHistoryOf } from './live-tables.ts';
import { answerSettlementOn, currentSeatPay, monthOfDate, paymentsThrough, settleExit, settlementOfferFor, type ExitMoney, type SettlementOffer } from './exit-money.ts';

type LiveWorld = loop.LiveWorld;

/** Save key of the coach's own career file. */
export const COACH_KEY = 'career.coach';
const STREAM_CONTRACT = 'career.coach.contract';

export interface CoachBoss {
  /** The seat he reports to when the expectation was set, or null with no boss. */
  readonly jobId: number | null;
  /** S4.1.1 hours culture, 0 to 1 (coach-ai reads 0 to 100). */
  readonly hoursCulture: number;
  /** CS-3: a flagged default until the boss's person record carries the facet. */
  readonly basis: 'assumption';
}

export interface CoachMoney {
  readonly startKind: wealth.StartMode['kind'];
  readonly opened: WorldDate;
  readonly opening: wealth.BalanceSheet;
  readonly riskLevel: 1 | 2 | 3 | 4 | 5;
  readonly savingsRate: number;
}

export interface CoachLife {
  readonly health: life.HealthRecord;
  readonly household: life.Household;
  readonly history: readonly life.WeekSummary[];
  /**
   * This week's blocks and asks with his answers, and the debts carried from earlier weeks (head-coach-nuance item 4).
   * Absent until the week loop puts work on his desk; the life screen then shows the week's bill.
   */
  readonly week?: CoachWeek;
}

/** The week's desk: what `life.billWeek` reads, less the base hours the boss's culture sets. */
export interface CoachWeek {
  readonly blocks: readonly life.WorkBlock[];
  readonly choices: Readonly<Record<string, life.BlockChoice>>;
  readonly strength: Readonly<Record<life.BlockKind, number>>;
  readonly asks: readonly life.Ask[];
  readonly answers: Readonly<Record<string, life.AskAnswer>>;
  readonly debts: readonly life.Debt[];
}

export interface CoachState {
  readonly personId: number;
  /** The seat the contract below was drafted for, or null when he holds none. */
  readonly jobId: number | null;
  readonly contract: contract.CoachContract | null;
  readonly boss: CoachBoss;
  readonly money: CoachMoney;
  /** Null for a person imported from a real-people pack (E8 caution 3). */
  readonly life: CoachLife | null;
  readonly market: { readonly applications: readonly market.Application[] };
  /** Jobs he left and the money they still move (E3.3; exit-money.ts). Absent in files made before it. */
  readonly exits?: readonly ExitMoney[];
  /** The chairs he has held since the file opened, with the contract month each began and its yearly pay (offset reads it). */
  readonly seats?: readonly SeatSpell[];
}

export interface SeatSpell { readonly jobId: number | null; readonly fromMonth: number; readonly annualCents: number }

/** Yearly pay of the chair he held in a contract month, from his seat history (0 with none or before it). */
export function seatPayOn(state: CoachState, month: number): number {
  let pay = 0;
  for (const s of state.seats ?? []) if (s.fromMonth <= month) pay = s.annualCents;
  return pay;
}

const CONTRACT_TIERS: ReadonlySet<string> = new Set<contract.ContractTier>(['pro', 'power_four', 'group_of_six']);
const HEAD_COACH = 'pos:head_coach';

/** Which hiring party runs a search, by the seat (E2.3.1). A table, so no code tests a level word (P1.3.3). */
const PARTY_FOR_HEAD: Readonly<Record<string, market.HiringParty>> = { pro: 'owner', college: 'athletic_director' };

export function coachStateOf(world: LiveWorld, personId: number): CoachState | null {
  const s = world.systemState.get(COACH_KEY) as CoachState | undefined;
  return s && s.personId === personId ? s : null;
}

const jobOf = (world: LiveWorld, personId: number): JobRecord | null => {
  let best: JobRecord | null = null;
  for (const j of world.jobs.values()) if (j.holderPersonId === personId && (!best || j.rung > best.rung)) best = j;
  return best;
};

const levelOf = (world: LiveWorld, teamId: number): string | null => {
  const team = world.teams.find((x) => x.id === teamId);
  return team ? (world.competitions.find((c) => c.id === team.competitionId)?.level ?? null) : null;
};

/** E6.1.2 start mode by the seat he holds when his file opens (CS-1 zeroes debt and costs). */
export function startModeFor(world: LiveWorld, personId: number, job: JobRecord | null): wealth.StartMode {
  const debt = param('careerScreens.startDebtCents');
  const costs = param('careerScreens.startMonthlyCostsCents');
  const rung = job?.rung ?? 0;
  if (rung <= 1) return { kind: 'student', studentDebtCents: debt };
  if (rung === 2) return { kind: 'graduate_assistant', studentDebtCents: debt };
  if (rung === 3) {
    const years = new Set(jobHistoryOf(world, personId).map((x) => x.row).flatMap((h) => {
      const end = h.ended?.seasonYear ?? world.date.seasonYear;
      return Array.from({ length: Math.max(0, end - h.started.seasonYear + 1) }, (_, i) => h.started.seasonYear + i);
    })).size;
    return { kind: 'quality_control', monthlyCostsCents: costs, yearsCoached: years, studentDebtCents: debt };
  }
  // E6.1.2 rows "position coach" to "head coach": savings from prior pay.
  return { kind: 'head_coach', monthlyCostsCents: costs, priorPayCents: wmoney.priorPay(world, personId) };
}

/** A contract for the seat he holds, drafted on the world's keyed stream; null where no pay band covers it. */
export function draftFor(world: LiveWorld, personId: number, job: JobRecord): contract.CoachContract | null {
  const tier = wmoney.defaultPayTier(world, job.teamId);
  if (tier === null || !CONTRACT_TIERS.has(tier)) return null;
  const pay = wmoney.seatPay(world, job);
  if (pay === null || pay <= 0) return null;
  const started = jobHistoryOf(world, personId).map((x) => x.row).filter((h) => h.jobId === job.id && h.ended === null)
    .reduce<number | null>((y, h) => (y === null || h.started.seasonYear > y ? h.started.seasonYear : y), null) ?? world.date.seasonYear;
  const end = world.staffContractEndYear.get(personId);
  const rng = stream(world.seed, STREAM_CONTRACT, [personId, job.id, started]);
  // He already holds the seat, so the drafted terms are the ones he signed (E3 state "active").
  const drafted = contract.draftContract({
    id: job.id, coachId: personId, employerId: job.teamId, jobId: job.id, seatId: job.catalogueId,
    tier: tier as contract.ContractTier, seat: job.positionId === HEAD_COACH ? 'head_coach' : 'assistant', rung: job.rung,
    startYear: started, firstYearPayCents: pay, ...(end !== undefined && end >= started ? { years: end - started + 1 } : {}),
  }, { next: () => rng.uniform() });
  return { ...drafted, state: 'active' };
}

/**
 * His file, made on first read and kept in the save; the contract is drafted again when his seat changes.
 * Returns null when the save has no such person.
 */
export function ensureCoachState(world: LiveWorld, personId: number): CoachState | null {
  const person: PersonRecord | undefined = world.people.get(personId);
  if (!person) return null;
  const job = jobOf(world, personId);
  const prior = coachStateOf(world, personId);
  if (prior && prior.jobId === (job?.id ?? null)) return prior;
  const subject: life.LifeSubject = { personId, imported: person.origin === 'imported' };
  const bossJobId = job?.reportsToJobId ?? null;
  // E3.3: the contract of the chair he just left is settled before the new one is drafted.
  const exits = [...(prior?.exits ?? [])];
  if (prior && prior.jobId !== null && prior.contract) exits.push(settleExit(world, { jobId: prior.jobId, teamId: prior.contract.employerId, ended: prior.contract }, job));
  const seats = [...(prior?.seats ?? []), { jobId: job?.id ?? null, fromMonth: monthOfDate(world.date), annualCents: currentSeatPay(world, job) }];
  const next: CoachState = {
    personId,
    jobId: job?.id ?? null,
    contract: job ? draftFor(world, personId, job) : null,
    boss: prior && prior.boss.jobId === bossJobId ? prior.boss : { jobId: bossJobId, hoursCulture: param('careerScreens.hoursCulture'), basis: 'assumption' },
    money: prior?.money ?? (() => {
      const mode = startModeFor(world, personId, job);
      return {
        startKind: mode.kind, opened: { seasonYear: world.date.seasonYear, dayIndex: world.date.dayIndex }, opening: wealth.openingSheet(mode),
        riskLevel: param('careerScreens.riskLevel') as CoachMoney['riskLevel'], savingsRate: param('careerScreens.savingsRate'),
      };
    })(),
    life: prior?.life ?? (subject.imported ? null : { health: life.newHealthRecord(subject), household: life.newHousehold(subject, []), history: [] }),
    market: prior?.market ?? { applications: [] },
    exits,
    seats,
  };
  world.systemState.set(COACH_KEY, next);
  return next;
}

/** The lump-sum offers his old employers have open now (E3.3.5), one per release at most. */
export function openSettlements(world: LiveWorld, state: CoachState): readonly SettlementOffer[] {
  const now = monthOfDate(world.date);
  const out: SettlementOffer[] = [];
  for (const e of state.exits ?? []) {
    const o = settlementOfferFor(e, levelOf(world, e.teamId), now, (m) => seatPayOn(state, m));
    if (o) out.push(o);
  }
  return out;
}

/** His answer to an old employer's open lump-sum offer, kept in his file. */
export function answerSettlement(world: LiveWorld, personId: number, jobId: number, accept: boolean): { readonly ok: true } | { readonly ok: false; readonly key: string } {
  const state = coachStateOf(world, personId);
  if (!state) return { ok: false, key: 'settlement.no_file' };
  const offer = openSettlements(world, state).find((o) => o.jobId === jobId);
  if (!offer) return { ok: false, key: 'settlement.no_offer' };
  const exits = (state.exits ?? []).map((e) => (e.jobId === jobId && !e.settlement ? answerSettlementOn(e, offer, accept) : e));
  world.systemState.set(COACH_KEY, { ...state, exits });
  return { ok: true };
}

export const dateText = (d: WorldDate): string => t('date.day', { season: d.seasonYear, day: d.dayIndex + 1 });

const personName = (world: LiveWorld, id: number): string => { const p = world.people.get(id); return p?.name ? `${p.name.first} ${p.name.last}` : ''; };
const teamName = (world: LiveWorld, teamId: number): string => (world.teams.find((x) => x.id === teamId) as TeamRecord | undefined)?.identity?.name ?? '';

/** Inputs of the four screens the file feeds, in the shapes the builders take (rights come from the caller). */
export interface CoachScreenInputs {
  contract(): contract.CoachContract | null;
  /** Jobs he left and the money each still moves (E3.3). */
  exits(): readonly ExitMoney[];
  jobMarket(rights: readonly string[]): JobMarketInput;
  finance(rights: readonly string[]): FinanceInput;
  life(rights: readonly string[], inSeason: boolean): LifeInput | null;
}

export function coachScreenInputs(world: LiveWorld, state: CoachState, cat: positions.Catalogue = positions.CATALOGUE): CoachScreenInputs {
  const today: WorldDate = { seasonYear: world.date.seasonYear, dayIndex: world.date.dayIndex };
  const known = (id: string): boolean => cat.jobs.some((j) => j.id === id);
  const job = state.jobId === null ? null : world.jobs.get(state.jobId) ?? null;
  const spot = (rung: number): market.CareerSpot => ({ rung, prestige: 0 }); // CS-4
  const ownPay = job ? wmoney.seatPay(world, job) ?? 0 : 0;

  return {
    contract: () => state.contract,
    exits: () => state.exits ?? [],
    jobMarket: (rights) => {
      const openings: market.Opening[] = [];
      for (const j of world.jobs.values()) {
        // A head chair someone holds as interim is open to applicants too (K8.4.2).
        const interimHead = j.positionId === HEAD_COACH && j.holding === 'interim' && j.holderPersonId !== state.personId;
        if ((j.holderPersonId !== null && !interimHead) || !known(j.catalogueId)) continue;
        const row = cat.job(j.catalogueId);
        if (!row.userHoldable || !row.onLadder) continue;
        const level = levelOf(world, j.teamId);
        if (!level) continue;
        const team = world.teams.find((x) => x.id === j.teamId) as TeamRecord | undefined;
        const head = j.positionId === HEAD_COACH;
        openings.push({
          id: j.id, teamId: j.teamId, seatId: j.id, level, rung: j.rung, prestige: 0, side: j.side, region: team?.identity?.place ?? '',
          isHeadCoach: head, reason: 'left', posted: j.vacantSince ?? today, party: head ? (PARTY_FOR_HEAD[level] ?? 'owner') : 'head_coach',
          stage: 'open', causeOpeningId: null, firmId: null,
        });
      }
      openings.sort((a, b) => b.rung - a.rung || a.id - b.id);
      // Once the world holds chairs for him (turnover userJobs), those are the ones he can apply for, and his
      // applications are the world's own record of them.
      const jobs = turnover.userJobsOf(world);
      const tracked = jobs.tick > 0 || jobs.held.length > 0 || jobs.applications.length > 0;
      const held = new Set(jobs.held.map((h) => h.seatId));
      const shown = tracked ? openings.filter((o) => held.has(o.seatId)) : openings;
      const applications: readonly market.Application[] = tracked ? jobs.applications.map((a) => ({
        openingId: a.seatId, personId: state.personId, route: 'letter' as const, date: { seasonYear: a.season, dayIndex: 0 }, bossLearned: false,
        response: a.stage === 'applied' ? 'pending' as const : a.stage === 'not_shortlisted' || a.stage === 'denied' ? 'declined' as const : 'interview_request' as const,
      })) : state.market.applications;
      return {
        rights, current: job ? spot(job.rung) : null,
        window: { open: shown.length > 0, until: null, next: null },
        openings: shown,
        label: (o) => {
          const j = world.jobs.get(o.seatId);
          return { team: teamName(world, o.teamId), level: t(`level.${o.level}`), title: j && known(j.catalogueId) ? cat.job(j.catalogueId).title : '', payCents: j ? wmoney.seatPay(world, j) : null };
        },
        // E4.4.1 signs from the world's record of his seat (own: news; his head coach's, heard on staff, E4.7.1).
        signs: turnover.userSecurityOf(world).signs.map((x) => ({ sign: x.sign, date: { seasonYear: x.season, dayIndex: x.dayIndex }, source: x.about === 'own' ? 'news' as const : 'staff' as const })),
        applications,
        // L4.2.1: his club's answer to each interview request it was asked (refused ones end the application).
        interviews: tracked ? jobs.applications.filter((a) => a.permission?.needed).map((a) => ({
          openingId: a.seatId, date: { seasonYear: a.season, dayIndex: 0 }, with: teamName(world, a.teamId),
          stage: t(a.permission!.granted ? 'market.permission.granted' : 'market.permission.refused', { rule: t(a.permission!.ruleText) }),
        })).concat(jobs.applications.flatMap((a) => (a.staffHires ?? []).map((h) => ({
          // E2.4.3: what became of each coach he named once he took the head chair.
          openingId: a.seatId, date: { seasonYear: a.season, dayIndex: 0 }, with: personName(world, h.personId),
          stage: t(`market.staffHire.${h.outcome}`, h.ruleText ? { rule: t(h.ruleText) } : {}),
        })))) : [],
        offers: [], today, dateText,
      };
    },
    finance: (rights) => {
      const entries: wealth.LedgerEntry[] = wmoney.personIncomeOf(world).income
        .filter((r) => r.personId === state.personId && r.seasonYear === world.date.seasonYear)
        .map((r) => ({ month: 1, account: 'cash', category: 'pay', amountCents: r.cents, source: teamName(world, r.teamId) }));
      // E3.3: what old employers paid him this year after offset, and a buyout he paid himself.
      const now = monthOfDate(world.date);
      const yearStart = now - (now % 12);
      for (const e of state.exits ?? []) {
        for (const p of paymentsThrough(e, now, (m) => seatPayOn(state, m))) {
          if (p.month >= yearStart && p.paidCents > 0) entries.push({ month: (p.month % 12) + 1, account: 'cash', category: 'other_income', amountCents: p.paidCents, source: t('finance.owedPay', { team: teamName(world, e.teamId) }) });
        }
        const b = e.buyout;
        if (b && b.payer === 'coach' && b.dueMonth >= yearStart && b.dueMonth <= now) {
          entries.push({ month: (b.dueMonth % 12) + 1, account: 'cash', category: 'other_income', amountCents: -b.totalCents, source: t('finance.buyout', { team: teamName(world, e.teamId) }) });
        }
      }
      return {
        rights, currency: 'USD', sheets: [{ date: dateText(state.money.opened), sheet: state.money.opening }], entries, lastYear: null,
        advisers: [],
        offers: openSettlements(world, state).map((o) => ({
          id: `settlement:${o.jobId}`, kind: 'settlement',
          terms: t('finance.settlementTerms', { team: teamName(world, o.teamId), amount: moneyText(o.amountCents), owed: moneyText(o.owedCents), offset: moneyText(o.expectedOffsetCents), advice: t(`finance.advice.${o.agentSays}`) }),
          deadline: t('finance.settlementOpen'),
        })),
        settings: { riskLevel: state.money.riskLevel, savingsRate: state.money.savingsRate },
        yearlyTakeHomeCents: ownPay, // CS-7
      };
    },
    life: (rights, inSeason) => {
      if (!state.life) return null;
      const required = job && life.RUNGS.includes(job.rung) ? life.requiredHours(job.rung, inSeason, state.boss.hoursCulture) : 0;
      const workDays = 6;
      const homePerDay = life.homeTarget(inSeason) / 7;
      const sleep = life.param('sleepNeedHours');
      // CS-8 / SW-7: the staff week's tasks on their due days; the boss's required hours are the floor of the week.
      const duties = staffPlanOf(world, job?.id ?? null);
      const dutyHours = duties.reduce((n, d) => n + d.hours, 0);
      const filler = Math.max(0, required - dutyHours);
      const days: life.DayPlan[] = Array.from({ length: 7 }, (_, i) => ({
        work: [
          ...(i < workDays && filler > 0 ? [{ taskId: 'required', category: 'meetings' as const, hours: filler / workDays, priority: 5, delegateId: null, required: true }] : []),
          // A task is worked from the first day of the week up to its due day (a due slot is a deadline); a day too
          // full for it gives by the E7.1.2 rule 6 order, so it is not marked required.
          ...duties.filter((d) => i <= d.dayIndex).map((d) => ({ taskId: d.dutyId, category: d.category, hours: d.hours / (d.dayIndex + 1), priority: 6, delegateId: null })),
        ],
        travelHours: 0, sleepHours: sleep, homeHours: homePerDay, facilityNight: false,
      }));
      const template = [
        ...(filler > 0 ? [{ task: t('task.required'), hours: Math.round(filler * 10) / 10 }] : []),
        ...duties.map((d) => ({ task: d.title, hours: Math.round(d.hours * 10) / 10 })),
      ];
      return {
        rights, week: world.week, result: life.runWeek({ days }, 0), history: state.life.history,
        health: state.life.health, household: state.life.household, events: [],
        template,
        realism: life.DEFAULT_LIFE_REALISM,
        ...(state.life.week ? { bill: { ...state.life.week, baseHours: required, carried: state.life.week.debts } } : {}),
      };
    },
  };
}

/** Ledger category of a staff duty kind (E7.1.1 categories; S3.1.1 duty kinds). */
const DUTY_CATEGORY: Readonly<Record<string, life.WorkItem['category']>> = {
  tagging: 'film', cards: 'film', drawings: 'film', tendency: 'film', self_scout: 'film', reel: 'film', snap_grades: 'film', video: 'film',
  chart: 'practice', signal: 'practice', scout_team: 'practice', drills: 'practice',
  meeting: 'meetings', plan: 'planning', plan_slice: 'planning', side_plan: 'planning', play_calling: 'planning', advice: 'planning', depth: 'planning',
  recruiting: 'recruiting', academics: 'players', personnel: 'players', staff: 'staff', hiring: 'staff', public: 'media',
};
const DUTY_TITLE = new Map(ladder.DUTIES.duties.map((d) => [d.id, d.title] as const));

/**
 * The user's open staff week as his time week charges it (SW-7): each task spread over the days up to its due day
 * (G-6 is the first day of the week, G the seventh; a task with no due day sits on the first). Empty when he holds no seat with duties, or
 * when the plan was written for another seat than the one the contract follows.
 */
function staffPlanOf(world: LiveWorld, jobId: number | null): { dutyId: string; title: string; category: life.WorkItem['category']; dayIndex: number; hours: number }[] {
  const plan = (world.systemState.get(STAFF_WORK_KEY) as Pick<StaffWorkState, 'plan'> | undefined)?.plan;
  if (!plan || (jobId !== null && plan.seatId !== jobId)) return [];
  return plan.tasks.map((x) => ({
    dutyId: x.dutyId, title: DUTY_TITLE.get(x.dutyId) ?? x.dutyId, category: DUTY_CATEGORY[x.kind] ?? 'staff',
    dayIndex: x.day === null ? 0 : x.day === 'G' ? 6 : 6 - Number(x.day.slice(2)), hours: x.hours,
  }));
}
