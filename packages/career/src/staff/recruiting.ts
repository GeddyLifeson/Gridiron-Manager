// Judging assistants on who they sign from their recruiting area (career realism gap 3,
// facts/college-recruiting-areas.json F-recruiting-area-0005). The league keeps the class ledger
// (`recruiting.recruitingLedger`); this file turns one program's ledger into demonstrated lines and record
// rows. No recruiting rating exists anywhere: a coach is described by what he signed and how his area's
// offers turned into signees against the rest of his own staff (binding ruling: people are described by
// demonstrated behaviour).
import { recruiting } from '@gm/league';
import { param } from './params.ts';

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
 * One program's class, judged coach by coach. A coach with fewer than `recruit.minAreaOffers` area offers
 * is not judged (too small a sample). The bar is the staff's own conversion over all areas: a coach above
 * it by `recruit.aboveMargin` landed more of his area than the staff did elsewhere.
 */
export function judgeRecruiters(rows: readonly recruiting.LedgerRow[], classYear: number): RecruiterJudgement[] {
  const offered = rows.reduce((n, r) => n + r.areaOffered, 0);
  const signed = rows.reduce((n, r) => n + r.areaOfferedSigned, 0);
  const staffRate = offered > 0 ? signed / offered : null;
  const margin = param('recruit.aboveMargin');
  return rows.map((r) => {
    const areaRate = r.areaOffered > 0 ? r.areaOfferedSigned / r.areaOffered : null;
    let verdict: RecruitingVerdict = 'too_few_offers';
    if (areaRate !== null && staffRate !== null && r.areaOffered >= param('recruit.minAreaOffers')) {
      verdict = areaRate >= staffRate + margin ? 'above_staff' : areaRate <= staffRate - margin ? 'below_staff' : 'with_staff';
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
