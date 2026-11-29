// College (FBS) body of each profile position: the body a college placeholder slot takes (world season
// placeholderTeam, bodies 'profile' at college level). Sources and per-number status:
// research/tuning/college-bodies-sources.md (project files), margins thread "Fit college bodies and scoring".
//
// Height and weight: ESPN FBS rosters 2025 (cfbfastR rosters, 137 FBS teams, all rostered players), checked against
// Elliott et al. 2016 (J Athl Train 51(5):373, ACC and Big Ten rosters) and Garstecki 2001 (D1 starters, 26 schools).
// OT/IOL and EDGE/DT split from the roster file's detailed tags only (small subsets): 1 of 3.
// Forty: Mann, Cowley and Weakley 2025 (J Strength Cond Res 39(1):41-47, electronic, D1 starters by group), Garstecki
// 2001 and NFL combine means (upper bound for speed). Kickers, punters and snappers have no college forty source: they
// keep the pro profile mean (pro value, flagged).
// No source gives FBS starter means by detailed position (all are all-roster or group-level): these are the best
// supported values, not starter means.
import type { ProfilePosition } from '../catalogue.ts';

export type BodyStatus = 'Verified' | '2 of 3' | '1 of 3' | 'pro profile';

export interface CollegeBody {
  readonly heightIn: number;
  readonly weightLb: number;
  /** Seconds; null: no college source, the pro profile mean stands in. */
  readonly fortyS: number | null;
  readonly status: { readonly heightIn: BodyStatus; readonly weightLb: BodyStatus; readonly fortyS: BodyStatus };
}

const b = (heightIn: number, weightLb: number, fortyS: number | null, h: BodyStatus, w: BodyStatus, f: BodyStatus): CollegeBody =>
  ({ heightIn, weightLb, fortyS, status: { heightIn: h, weightLb: w, fortyS: f } });

export const COLLEGE_BODY_SOURCE = 'research/tuning/college-bodies-sources.md' as const;

/** FB has no college source: a missing position takes the pro profile body. */
export const COLLEGE_BODIES: Readonly<Partial<Record<ProfilePosition, CollegeBody>>> = {
  QB: b(74.0, 208, 4.70, 'Verified', 'Verified', '2 of 3'),
  RB: b(70.5, 204, 4.55, 'Verified', '2 of 3', '2 of 3'),
  WR: b(72.3, 190, 4.50, '2 of 3', 'Verified', 'Verified'),
  TE: b(76.2, 243, 4.74, '2 of 3', 'Verified', 'Verified'),
  OT: b(76.8, 299, 5.14, '1 of 3', '1 of 3', '1 of 3'),
  IOL: b(75.2, 300, 5.22, '1 of 3', '1 of 3', '1 of 3'),
  EDGE: b(75.7, 250, 4.83, '2 of 3', '2 of 3', '2 of 3'),
  DT: b(74.7, 294, 5.08, '1 of 3', '1 of 3', '2 of 3'),
  LB: b(73.6, 227, 4.67, 'Verified', 'Verified', 'Verified'),
  CB: b(71.9, 185, 4.50, '2 of 3', '2 of 3', 'Verified'),
  S: b(72.2, 195, 4.53, '2 of 3', '2 of 3', 'Verified'),
  K: b(71.8, 191, null, '2 of 3', '2 of 3', 'pro profile'),
  P: b(73.9, 206, null, '1 of 3', '1 of 3', 'pro profile'),
  LS: b(73.0, 219, null, '1 of 3', '1 of 3', 'pro profile'),
};
