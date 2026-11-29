// Judging assistants on who they sign from their recruiting area (career realism gap 3,
// facts/college-recruiting-areas.json F-recruiting-area-0005). The league keeps the class ledger
// (`recruiting.recruitingLedger`); this file turns one program's ledger into demonstrated lines and record
// rows. No recruiting rating exists anywhere: a coach is described by what he signed and how his area's
// offers turned into signees against the rest of his own staff (binding ruling: people are described by
// demonstrated behaviour).
import { recruiting } from '@gm/league';

export type RecruitingVerdict = 'above_staff' | 'with_staff' | 'below_staff' | 'too_few_offers';

export interface RecruiterJudgement {
  readonly staffId: number;
  readonly classYear: number;
  readonly verdict: RecruitingVerdict;
  /** Signed of offered in his own area, or null when he had no area offers. */
  readonly areaRate: number | null;
  /** The program's rate over every area, the bar he is held to. */
  readonly staffRate: number | null;
  readonly signees: number;
  readonly areaSignees: number;
  readonly ranked: number;
  /** Plain words for his record and a boss's read, built only from counts. */
  readonly line: string;
}

/** The `record_unit_result` payload (career/record/events.ts) for a judged class, or null when not judged. */
export interface RecruitingRecordRow {
  readonly type: 'record_unit_result';
  readonly coachId: number;
  readonly payload: { readonly dutyFamily: 'recruiting'; readonly simulated: boolean; readonly unit: 'recruiting_area'; readonly aboveExpectation: boolean };
}

function lineFor(r: recruiting.LedgerRow, classYear: number): string {
  const parts = [`${classYear} class: signed ${r.signees}`];
  if (r.areaOffered > 0) parts.push(`${r.areaOfferedSigned} of ${r.areaOffered} offered in his area`);
  if (r.ranked > 0) parts.push(`${r.ranked} on the national list`);
  return parts.join(', ');
}

/**
 * The test a staff's numbers can bear. A coach's area class is a handful of offers, so the comparison is the
 * exact binomial test (facts/college-recruiting-areas.json F-recruiting-area-0014: the exact method where the
 * normal approximation's sample rule fails) at the conventional two-sided 5 percent level (F-recruiting-area-0013,
 * Verified). No margin or minimum count is chosen: a coach is judged when his offers could show a real
 * difference at that level, and above or below only when they do.
 */
export const JUDGE_ALPHA = 0.05;

/** Binomial probabilities P(X = i), i = 0..n, by products only (core math, P1.1.1). */
function binomialPmf(n: number, p: number): number[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    let v = 1;
    for (let j = 0; j < i; j++) v *= ((n - j) / (j + 1)) * p;
    for (let j = 0; j < n - i; j++) v *= 1 - p;
    out.push(v);
  }
  return out;
}

/** One-sided exact tails for k successes in n at rate p: P(X >= k) and P(X <= k). */
export function binomialTails(k: number, n: number, p: number): { atLeast: number; atMost: number } {
  const pmf = binomialPmf(n, p);
  let atLeast = 0, atMost = 0;
  for (let i = 0; i <= n; i++) { if (i >= k) atLeast += pmf[i]!; if (i <= k) atMost += pmf[i]!; }
  return { atLeast, atMost };
}

/**
 * One program's class, judged coach by coach. The bar is the conversion of the rest of his staff over their
 * areas (his own offers left out, so he is not tested against himself). A coach whose offers could not show a
 * difference at `JUDGE_ALPHA` either way (all signed or none signed would still be chance) is not judged.
 */
export function judgeRecruiters(rows: readonly recruiting.LedgerRow[], classYear: number): RecruiterJudgement[] {
  const offered = rows.reduce((n, r) => n + r.areaOffered, 0);
  const signed = rows.reduce((n, r) => n + r.areaOfferedSigned, 0);
  const staffRate = offered > 0 ? signed / offered : null;
  const tail = JUDGE_ALPHA / 2;
  return rows.map((r) => {
    const areaRate = r.areaOffered > 0 ? r.areaOfferedSigned / r.areaOffered : null;
    const restOffered = offered - r.areaOffered;
    const bar = restOffered > 0 ? (signed - r.areaOfferedSigned) / restOffered : null;
    let verdict: RecruitingVerdict = 'too_few_offers';
    if (areaRate !== null && bar !== null) {
      const best = binomialTails(r.areaOffered, r.areaOffered, bar).atLeast;
      const worst = binomialTails(0, r.areaOffered, bar).atMost;
      if (best <= tail || worst <= tail) {
        const t = binomialTails(r.areaOfferedSigned, r.areaOffered, bar);
        verdict = t.atLeast <= tail ? 'above_staff' : t.atMost <= tail ? 'below_staff' : 'with_staff';
      }
    }
    return { staffId: r.staffId, classYear, verdict, areaRate, staffRate, signees: r.signees, areaSignees: r.areaSignees, ranked: r.ranked, line: lineFor(r, classYear) };
  });
}

/** Record rows for the judged coaches (with_staff counts as not above). Unjudged coaches add nothing. */
export function recruitingRecordRows(judged: readonly RecruiterJudgement[], simulated: boolean): RecruitingRecordRow[] {
  return judged.filter((j) => j.verdict !== 'too_few_offers').map((j) => ({
    type: 'record_unit_result', coachId: j.staffId,
    payload: { dutyFamily: 'recruiting', simulated, unit: 'recruiting_area', aboveExpectation: j.verdict === 'above_staff' },
  }));
}
