// Interviews at pre-draft facility visits (M4.3.3, D5.1.1 rule 5; DC-08 to DC-11, DECISIONS.md). A visit is
// where a club learns what film cannot show: how a prospect thinks about football and what kind of person he
// is (no drills are allowed at a visit; interviews, physicals and written tests are: F-draft-circuit-0001
// notes). The user picks lines of questioning; each line looks at one or two mental attributes (D4, the
// engine's ISS attributes) or character facets (D5, trait block), with the D6.4.2 interview noise. What leaves
// this file is behaviour in words and, for mental attributes only, evidence items for the D6 estimate. A
// character facet never becomes a number on a screen (M4.3.3 outputs, X1).
//
// Truth is read only here, through `scouting.observe` (MA-48).
import { stream } from '@gm/engine-core';
import { scouting as sc } from '@gm/people';
import type { loop } from '@gm/world';

type LiveWorld = loop.LiveWorld;

/** The six lines of questioning (M4.3.3 "3 of 6 lines"; rule 2 names board work and bad-play review). */
export const INTERVIEW_LINES = ['board', 'film_review', 'incident', 'install', 'work', 'team'] as const;
export type InterviewLine = (typeof INTERVIEW_LINES)[number];

/** M4.3.3 starting value: the user picks 3 of the 6 lines in one interview. */
export const LINES_PER_INTERVIEW = 3;
/** DC-09: the lines used when the user does not pick (the three the M4.3.3 decision names). */
export const DEFAULT_LINES: readonly InterviewLine[] = ['board', 'film_review', 'incident'];

type Key = { readonly kind: 'attribute' | 'facet'; readonly id: string };
const A = (id: string): Key => ({ kind: 'attribute', id });
const F = (id: string): Key => ({ kind: 'facet', id });

/** What each line samples (M4.3.3 rule 2; DC-08 for the four lines the rule does not spell out). */
export const LINE_SAMPLES: Readonly<Record<InterviewLine, readonly Key[]>> = {
  board: [A('football_intelligence'), A('play_recognition')],
  film_review: [A('composure'), F('coachability')],
  incident: [F('maturity'), F('discipline')],
  install: [A('processing_speed'), A('assignment_discipline')],
  work: [F('work_habits'), F('love_of_football')],
  team: [F('leadership'), F('team_orientation')],
};

/**
 * D5.1.1 rule 5: prospects present themselves well on these facets. The size is the applicant-versus-
 * non-applicant gap on personality scales (F-draft-circuit-0006) times the facet population sd (DC-10).
 */
export const PRESENTED_FACETS: ReadonlySet<string> = new Set(['work_habits', 'coachability', 'maturity']);
/** F-draft-circuit-0006 (1 of 3): applicants score 0.45 sd above non-applicants on conscientiousness (Birkeland 2006). */
export const PRESENTATION_SD = 0.45;
/** Facet population sd: the X1.2.1 default row 0:50:100 over `traitSideSdDivisor` 6 (people generator). */
const FACET_SD = 50 / 6;

/** One look from an interview: an observed value with its evidence variance (never the truth). */
export interface InterviewItem { readonly kind: 'attribute' | 'facet'; readonly id: string; readonly value: number; readonly variance: number }
export interface InterviewRecord {
  readonly by: number;
  readonly daysOut: number;
  readonly lines: readonly InterviewLine[];
  readonly items: readonly InterviewItem[];
  /** Observed behaviour, one line per sampled attribute or facet (M4.3.3 "observed behaviour in words"). */
  readonly notes: readonly string[];
}

/** Words by sampled key: [above the usual, about usual, below the usual] (DC-11). */
const WORDS: Readonly<Record<string, readonly [string, string, string]>> = {
  football_intelligence: ['Drew up his college protection calls on the board without notes', 'Explained his college offense in broad strokes', 'Could not say why his college offense changed its protections'],
  play_recognition: ['Named the coverage on every clip we froze', 'Picked out most coverages on the clips we froze', 'Missed basic coverages on the clips we froze'],
  composure: ['Stayed even while we replayed his worst plays', 'Got short with us once on his bad plays', 'Grew agitated when we replayed his worst plays'],
  coachability: ['Owned his mistakes on film and asked how to fix them', 'Took the corrections on film without much to say', 'Blamed teammates for his bad plays on film'],
  maturity: ['Talked through the incident plainly and said what he changed', 'Gave a rehearsed account of the incident', 'Played the incident down and blamed others'],
  discipline: ['Laid out his weekly routine hour by hour', 'Spoke of a routine in general terms', 'Admitted to missed meetings and classes at school'],
  processing_speed: ['Took in a new protection on the board and taught it back at once', 'Taught a new protection back with some prompting', 'Lost the new protection when we changed one detail'],
  assignment_discipline: ['Had his assignment right on every variation when we came back to it', 'Had most variations right when we came back to them', 'Mixed up the variations when we came back to them'],
  work_habits: ['Described a detailed daily training plan', 'Described his training in general terms', 'Could not describe how he trains'],
  love_of_football: ['Talked football through lunch without being asked', 'Talked football when asked', 'Seemed to tire of football talk early'],
  leadership: ['Named teammates he pulled along and how he did it', 'Spoke of leading by example', 'Described no role in his locker room'],
  team_orientation: ['Talked about his unit before himself throughout', 'Spoke of team and self about evenly', 'Turned most answers to his own numbers'],
};

/** Gap from the usual value, in sd of the usual spread, beyond which the words change (DC-11). */
const WORD_CUT_SD = 1;

function truthOf(w: LiveWorld, personId: number, k: Key): number | null {
  const p = w.people.get(personId);
  if (!p) return null;
  const v = k.kind === 'attribute' ? p.playing?.attributes[k.id] : p.traitBlock?.facets[k.id];
  return typeof v === 'number' ? v : null;
}

/** The usual value and spread of a key among the draft pool (attributes) or the population (facets). */
export interface Usual { readonly mean: number; readonly sd: number }
export function usualOf(w: LiveWorld, pool: readonly number[], k: Key): Usual {
  if (k.kind === 'facet') return { mean: 50, sd: FACET_SD };
  let s = 0, s2 = 0, n = 0;
  for (const id of pool) { const v = w.people.get(id)?.playing?.attributes[k.id]; if (typeof v === 'number') { s += v; s2 += v * v; n++; } }
  if (n < 2) return { mean: 50, sd: FACET_SD };
  const mean = s / n;
  return { mean, sd: Math.max(1, Math.sqrt(Math.max(0, s2 / n - mean * mean))) };
}

/** Normalises the user's pick: known lines, no repeats, at most LINES_PER_INTERVIEW; empty means the default. */
export function pickLines(lines: readonly string[] | undefined): readonly InterviewLine[] | null {
  if (!lines || lines.length === 0) return DEFAULT_LINES;
  const out: InterviewLine[] = [];
  for (const l of lines) {
    if (!(INTERVIEW_LINES as readonly string[]).includes(l)) return null;
    if (!out.includes(l as InterviewLine)) out.push(l as InterviewLine);
  }
  return out.length > LINES_PER_INTERVIEW ? null : out;
}

/** Runs one interview of a prospect by person `by` on `daysOut` (one D6.4.2 interview unit per sampled key). */
export function interview(w: LiveWorld, pool: readonly number[], personId: number, by: number, daysOut: number, lines: readonly InterviewLine[]): InterviewRecord {
  const items: InterviewItem[] = [];
  const notes: string[] = [];
  for (const line of lines) {
    for (const k of LINE_SAMPLES[line]) {
      const truth = truthOf(w, personId, k);
      if (truth === null) continue;
      const usual = usualOf(w, pool, k);
      const obs = sc.observe(truth, {
        attribute: k.id, source: 'interview', units: 1, date: w.date, evaluator: { id: by, line: `staff:${by}` },
        skill: sc.p('skill.userTerm'), estimateMean: usual.mean, opponent: null,
      }, sc.NO_LEAN, stream(w.seed, 'career', ['career.draftCircuit', 'interview', w.date.seasonYear, personId, by, daysOut, k.id]));
      const value = obs.value + (k.kind === 'facet' && PRESENTED_FACETS.has(k.id) ? PRESENTATION_SD * FACET_SD : 0);
      items.push({ kind: k.kind, id: k.id, value, variance: obs.variance });
      const z = (value - usual.mean) / usual.sd;
      const words = WORDS[k.id]!;
      notes.push(z >= WORD_CUT_SD ? words[0] : z <= -WORD_CUT_SD ? words[2] : words[1]);
    }
  }
  return { by, daysOut, lines, items, notes };
}

/** The club's mental-attribute bands for a prospect from its interviews (D6 estimate; facets stay words). */
export function mentalBands(w: LiveWorld, pool: readonly number[], personId: number, recs: readonly InterviewRecord[]): Readonly<Record<string, { mean: number; variance: number; low: number; high: number; looks: number }>> {
  const born = w.people.get(personId)?.birthDate.seasonYear;
  const age = born === undefined ? 0 : w.date.seasonYear - born;
  const est: Record<string, sc.Estimate> = {};
  for (const r of recs) for (const it of r.items) {
    if (it.kind !== 'attribute') continue;
    const cur = est[it.id] ?? sc.priorFor({ positionLevelMean: usualOf(w, pool, A(it.id)).mean, publicImplied: null, information: 'none', date: w.date });
    est[it.id] = sc.update(cur, { attribute: it.id, value: it.value, variance: it.variance, units: 1, date: w.date, evaluator: { id: r.by, line: `staff:${r.by}` } }, age, () => sc.p('skill.userTerm'));
  }
  const out: Record<string, { mean: number; variance: number; low: number; high: number; looks: number }> = {};
  for (const [a, e] of Object.entries(est)) { const b = sc.band(e); out[a] = { mean: b.mean, variance: e.variance, low: b.low, high: b.high, looks: e.evidenceCount }; }
  return out;
}
