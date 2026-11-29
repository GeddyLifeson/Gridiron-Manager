// The money side of the user leaving a job (E3.3): what his old employer still owes him after a firing or a
// head coach change (E3.3.1), reduced month by month by what his next coaching job pays (offset, E3.3.2), and
// the buyout he or his new employer owes when he leaves early for another job (E3.3.4). It runs on the career
// contract module (termination.ts) against the contract in his coach file (career.coach), at the moment the
// file sees that his seat changed, before the contract is drafted again for the new seat.
//
// Which way the job ended is read from the world's own records: a firing is in his job-security record
// (turnover userSecurity exits); a new chair on another team that no firing explains is a move he chose
// (his accepted application); no chair and no firing is a release by a new head coach (X8.4.1 cascade); a
// new chair on the same team is a new contract with the same employer, which owes nothing.
//
// Assumptions (flagged here, EX-1 to EX-4):
//   EX-1 world day 0 of a season is read as January 1 of that year, the month the drafted contract starts
//        (draftFor sets no start month, so contract.draftContract starts it in January); months are 1/12 of 365 days.
//   EX-2 a move is never inside a contract's resignation window: the calendar of windows (E3.3.4) is not
//        built, so no early move is a breach.
//   EX-3 offset reads only coaching pay (his new seat's band median, MO-05); other football and outside
//        income are 0 until the world pays them. The market floor (E3.3.2 rule 4) never triggers, since the
//        new salary is the band median itself.
//   EX-5 a settlement offer, once made, stays open until he answers or the payments end; a declined offer is
//        not made again (no case read shows a second offer).
//   EX-6 the expected offset the club and his agent weigh is his coaching pay at the offer month carried over
//        every month still owed (EX-3's pay read, assumed to last).
//   EX-4 the old club's charge for what it owes him is not posted to a club ledger: off-screen clubs carry
//        no coach contracts (turnover TO-04), so only his own file records the money.
import { contract } from '@gm/career';
import { stream } from '@gm/engine-core';
import type { JobRecord } from '@gm/schema';
import { money as wmoney, turnover, type loop } from '@gm/world';

type LiveWorld = loop.LiveWorld;

const STREAM_BUYOUT = 'career.coach.buyout';
const HEAD_COACH = 'pos:head_coach';
const DAYS_PER_YEAR = 365;

export type ExitReason = 'fired_without_cause' | 'head_coach_changed' | 'left_for_job' | 'same_employer' | 'term_over';

export interface ExitBuyout {
  readonly amountCents: number;
  readonly payer: 'new_employer' | 'coach';
  /** With the new employer's tax gross-up when it pays (E3.3.4 rule 8). */
  readonly totalCents: number;
  readonly dueMonth: number;
}

/** One job he left, and the money it still moves. */
export interface ExitMoney {
  readonly jobId: number;
  readonly teamId: number;
  /** Contract month (contract.monthIndex) the job ended. */
  readonly month: number;
  readonly reason: ExitReason;
  /** The contract as it stood when the job ended (its offset terms apply to every payment below). */
  readonly ended: contract.CoachContract;
  /** What the old employer pays from `month` on, before offset (E3.3.1). */
  readonly owed: readonly contract.MonthAmount[];
  readonly buyout: ExitBuyout | null;
  /** Why no buyout was owed on an early move, when none was. */
  readonly free: 'retired' | 'no_buyout' | 'promotion_waiver' | 'club_released' | null;
  /** His answer to the old employer's lump-sum offer (E3.3.5), once given. */
  readonly settlement?: { readonly answer: 'accepted' | 'declined'; readonly month: number; readonly amountCents: number };
}

// ---- E3.3.5 settlement offer ----

/**
 * Days from a firing to the offer: every negotiated settlement found that ended without a lawsuit was agreed
 * by day 46 in 3 of 4 cases (Chryst 1, McElwain 30, Muschamp 45-46; Bielema final 67; median 38;
 * F-coach-exit-0013), so the offer comes at one contract month.
 */
export const SETTLEMENT_OFFER_DAYS = 45;
/**
 * Levels whose clubs offer a reduced lump sum. College only: no NFL coach was found taking a negotiated
 * reduced lump sum, and NFL coaching guarantees are offset guarantees the clubs contest rather than
 * discount (F-coach-exit-0014). A table, so no code tests a level word (P1.3.3).
 */
export const SETTLEMENT_LEVELS: Readonly<Record<string, boolean>> = { college: true, pro: false };

export interface SettlementOffer {
  readonly jobId: number;
  readonly teamId: number;
  /** Contract month the offer is made. */
  readonly month: number;
  /** Nominal amount still owed from that month, before offset. */
  readonly owedCents: number;
  /** What the payments are expected to lose to offset (EX-6). */
  readonly expectedOffsetCents: number;
  readonly amountCents: number;
  /** His agent's advice (E3.3.5: the coach weighs the lump sum against the payments after offset). */
  readonly agentSays: 'take' | 'keep_payments';
}

/** Contract month of the offer after a release dated `month`. */
export const settlementOfferMonth = (month: number): number => month + Math.round(SETTLEMENT_OFFER_DAYS / (DAYS_PER_YEAR / 12));

/**
 * The old employer's lump-sum offer on a release (E3.3.5), or null: none on a move or a term run out, none at a
 * level whose clubs do not settle, none once answered, none before the offer month or after the last payment.
 * The club offers only when the lump sum costs it less than the payments it expects to make after offset
 * ("the club offers when its estimate of future offsets is low"); the share is the career contract formula.
 */
export function settlementOfferFor(e: ExitMoney, level: string | null, now: number, seatPayOn: (month: number) => number): SettlementOffer | null {
  if (e.reason !== 'fired_without_cause' && e.reason !== 'head_coach_changed') return null;
  if (level === null || SETTLEMENT_LEVELS[level] !== true || e.settlement) return null;
  const at = settlementOfferMonth(e.month);
  if (now < at) return null;
  const left = e.owed.filter((m) => m.month >= now);
  if (left.length === 0) return null;
  const owedCents = left.reduce((a, m) => a + m.cents, 0);
  const pay = seatPayOn(now); // EX-6
  const expectedOffsetCents = e.ended.offset.on ? left.reduce((a, m) => a + Math.min(m.cents, Math.round(pay / 12)), 0) : 0;
  const amountCents = contract.settlementOffer(owedCents, expectedOffsetCents);
  if (amountCents >= owedCents - expectedOffsetCents) return null;
  return {
    jobId: e.jobId, teamId: e.teamId, month: now, owedCents, expectedOffsetCents, amountCents,
    agentSays: contract.coachAcceptsSettlement(amountCents, owedCents, expectedOffsetCents) ? 'take' : 'keep_payments',
  };
}

/**
 * His answer to an open offer. Accepting closes the contract (contract.settle: no later payments, no offset)
 * for one payment now; `ended` keeps the terms the payments before it were made under.
 */
export function answerSettlementOn(e: ExitMoney, offer: SettlementOffer, accept: boolean): ExitMoney {
  return {
    ...e,
    settlement: { answer: accept ? 'accepted' : 'declined', month: offer.month, amountCents: accept ? offer.amountCents : 0 },
  };
}

/** EX-1: the contract month of a world date. */
export function monthOfDate(d: { readonly seasonYear: number; readonly dayIndex: number }): number {
  return contract.monthIndex(d.seasonYear, 1) + Math.min(11, Math.floor((d.dayIndex * 12) / DAYS_PER_YEAR));
}

const firedFrom = (world: LiveWorld, jobId: number, since: number): boolean =>
  turnover.userSecurityOf(world).exits.some((x) => x.kind === 'fired' && x.seatId === jobId && x.season >= since);

/** Why the chair `old` ended, given the chair he holds now (or none). */
export function exitReason(world: LiveWorld, old: { readonly jobId: number; readonly teamId: number; readonly ended: contract.CoachContract }, now: JobRecord | null, month: number): ExitReason {
  if (now && now.teamId === old.teamId) return 'same_employer';
  if (firedFrom(world, old.jobId, old.ended.startYear)) return 'fired_without_cause';
  if (month >= contract.termEnd(old.ended)) return 'term_over';
  return now ? 'left_for_job' : 'head_coach_changed';
}

/** E3.3.4 promotion waiver: a head coach chair, or a coordinator chair that calls plays. */
const isPromotion = (now: JobRecord): boolean => now.positionId === HEAD_COACH || now.callsPlays === true;

/** Settle the contract of the chair he just left. */
export function settleExit(world: LiveWorld, old: { readonly jobId: number; readonly teamId: number; readonly ended: contract.CoachContract }, now: JobRecord | null): ExitMoney {
  const month = monthOfDate(world.date);
  const reason = exitReason(world, old, now, month);
  const base = { jobId: old.jobId, teamId: old.teamId, month, reason, ended: old.ended };
  if (reason === 'fired_without_cause' || reason === 'head_coach_changed') {
    // E3.3.1: an assistant released by a new head coach is owed under the head-coach-change terms.
    const why: contract.EndReason = reason === 'head_coach_changed' && old.ended.seat === 'assistant' ? 'head_coach_changed' : 'fired_without_cause';
    const o = contract.owedOnEnd(old.ended, month, why);
    return { ...base, owed: o.schedule, buyout: null, free: null };
  }
  if (reason === 'left_for_job' && now) {
    const r = contract.leaveEarly(old.ended, { month, isPromotion: isPromotion(now), insideWindow: false, retiring: false }); // EX-2
    if (r.kind === 'needs_release') return { ...base, owed: [], buyout: null, free: 'club_released' };
    if (r.kind === 'free' || r.amountCents <= 0) return { ...base, owed: [], buyout: null, free: r.kind === 'free' ? r.why : 'no_buyout' };
    const rng = stream(world.seed, STREAM_BUYOUT, [old.jobId, now.id, world.date.seasonYear]);
    const p = contract.buyoutPayer({ next: () => rng.uniform() }, r.amountCents);
    return { ...base, owed: [], buyout: { amountCents: r.amountCents, payer: p.payer, totalCents: p.totalCents, dueMonth: month + Math.ceil(r.dueInDays / (DAYS_PER_YEAR / 12)) }, free: null };
  }
  return { ...base, owed: [], buyout: null, free: null };
}

/** One month's payment from an old employer after offset (E3.3.2). */
export interface ExitPayment {
  readonly month: number;
  readonly scheduledCents: number;
  readonly offsetCents: number;
  readonly paidCents: number;
}

/**
 * The old employer's payments up to `throughMonth`, each reduced by his coaching pay that month (EX-3: the
 * new seat's yearly pay over 12, from the month he holds it). `seatPayOn(month)` gives the yearly pay of the
 * chair he held in that month, or 0 with none.
 */
export function paymentsThrough(e: ExitMoney, throughMonth: number, seatPayOn: (month: number) => number): readonly ExitPayment[] {
  const settled = e.settlement?.answer === 'accepted' ? e.settlement : null;
  const lump: ExitPayment[] = settled && settled.month <= throughMonth ? [{ month: settled.month, scheduledCents: settled.amountCents, offsetCents: 0, paidCents: settled.amountCents }] : [];
  return [...e.owed.filter((m) => m.month <= throughMonth && (!settled || m.month < settled.month)).map((m) => {
    const annual = seatPayOn(m.month);
    const r = contract.applyOffset(e.ended, m.cents, { coachingCents: Math.round(annual / 12), otherFootballCents: 0, nonFootballCents: 0 }, { newAnnualSalaryCents: annual, newBandMedianCents: annual });
    return { month: m.month, scheduledCents: m.cents, offsetCents: r.offsetCents, paidCents: r.paidCents };
  }), ...lump];
}

/** Yearly pay of the chair he holds now, for offset (EX-3). */
export function currentSeatPay(world: LiveWorld, job: JobRecord | null): number {
  return job ? wmoney.seatPay(world, job) ?? 0 : 0;
}
