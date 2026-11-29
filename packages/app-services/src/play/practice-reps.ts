// A practice block's reps as development credit (D7.2.1): each technique exposure the resolver hands on
// (H3.5.1) becomes a D7.2.1 activity line for the player, and league `development.creditReps` turns the
// lines into quality reps per attribute. The practice desk adds them to the seat team's season ledger in
// the world (turnover practice-ledger.ts), which the development pass reads for the in-season window.
//
// Activity of a period (D7.2.1 kinds):
// - individual periods: `individual`, `individual_reps_per_minute` reps per minute (H3.5.1 param);
// - one-on-ones and the competition period: `competitive`; seven-on-seven: `sevenOnSeven`;
// - walk tempo or a walkthrough period: `walkThrough`; a scout player's rep: `scoutTeam`;
// - other group and team periods: `teamPeriod`.
// Attributes: a drill's techniques through DRILL_ATTRIBUTES, kept to what the player's position works
// (D7.2.1 WORKED); a period with no drills works every attribute his position works.
import { development, practice as pr } from '@gm/league';
import type { AttributeId } from '@gm/schema';
import { DRILL_ATTRIBUTES } from './practice-teaching.ts';

const COMPETITIVE: ReadonlySet<string> = new Set(['one_on_one_rush', 'one_on_one_wr_db', 'competition']);

/** The D7.2.1 activity a rep or minute of this period counts as. */
export function activityOf(per: pr.Period, scout: boolean): development.Activity {
  if (scout) return 'scoutTeam';
  const t = pr.periodType(per.type);
  if (t.kind === 'individual') return 'individual';
  if (t.kind === 'walkthrough' || per.tempo === 'walk') return 'walkThrough';
  if (COMPETITIVE.has(per.type)) return 'competitive';
  if (per.type === 'seven_on_seven') return 'sevenOnSeven';
  return 'teamPeriod';
}

/** Attributes an exposure trains for a player at `position`: drilled techniques he works, or all he works. */
export function exposureAttributes(position: string, techniques: readonly string[]): AttributeId[] {
  const worked = development.WORKED[development.familyOf(position)];
  const drilled = new Set<AttributeId>();
  let anyDrill = false;
  for (const t of techniques) {
    const attrs = DRILL_ATTRIBUTES[t];
    if (!attrs) continue;
    anyDrill = true;
    for (const a of attrs) drilled.add(a);
  }
  return anyDrill ? worked.filter((a) => drilled.has(a)) : [...worked];
}

/**
 * Credited reps per player and attribute for one resolved practice (D7.2.1). `positionOf` reads the
 * player's world position; players it does not know are skipped.
 */
export function practiceCredits(
  practice: pr.Practice, result: Pick<pr.PracticeResult, 'technique'>, positionOf: (personId: string) => string | undefined,
): Map<string, Partial<Record<AttributeId, number>>> {
  const n = development.devNumbers();
  const periods = new Map(practice.periods.map((p) => [p.number, p]));
  const perMinute = pr.P('individual_reps_per_minute');
  const lines = new Map<string, development.ActivityLine[]>();
  for (const e of result.technique) {
    const per = periods.get(e.period);
    const pos = positionOf(e.personId);
    if (!per || pos === undefined) continue;
    const attributes = exposureAttributes(pos, e.techniques);
    if (attributes.length === 0) continue;
    const kind = activityOf(per, e.scout);
    const count = kind === 'individual' ? per.minutes * perMinute : 1;
    const l = lines.get(e.personId);
    const line: development.ActivityLine = { kind, count, attributes };
    if (l) l.push(line); else lines.set(e.personId, [line]);
  }
  const out = new Map<string, Partial<Record<AttributeId, number>>>();
  for (const id of [...lines.keys()].sort()) out.set(id, development.creditReps(n, lines.get(id)!));
  return out;
}
