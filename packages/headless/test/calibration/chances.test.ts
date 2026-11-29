// Engine last-down chance counts (calibration/chances.ts) on hand-made rows.
import { describe, it, expect } from 'vitest';
import type { PlayByPlayRow } from '@gm/schema';
import { countGame, emptyCounts, mergeCounts, tableOf } from '../../src/calibration/chances.ts';

const base = { playKind: 'scrimmage', noPlay: false, kickKind: null, offenseKind: 'run', resultType: 'run', period: 1, offense: 0, firstDown: false, touchdown: false, interception: false, fumbleLost: false, down: 4, distanceYd: 2, yardsToGoalYd: 60, ballOnYd: 40, kickDistanceYd: null } as const;
const row = (o: Partial<Record<keyof PlayByPlayRow, unknown>>): PlayByPlayRow => ({ ...base, ...o }) as unknown as PlayByPlayRow;

describe('engine chance counts', () => {
  it('counts conversions by band, field goals by kick band, punt ends and tries', () => {
    const c = emptyCounts();
    countGame(c, [
      row({ firstDown: true }), // fourth and 2, converted
      row({ distanceYd: 0.3 }), // fourth and inches: band 1, failed
      row({ down: 3, distanceYd: 12, touchdown: true }),
      row({ kickKind: 'field_goal', offenseKind: null, resultType: 'field_goal_good', kickDistanceYd: 47 }),
      row({ kickKind: 'punt', offenseKind: null, resultType: 'punt', yardsToGoalYd: 65 }),
      row({ offense: 1, down: 1, distanceYd: 10, ballOnYd: 22 }), // receiving team's first snap: its own 22
      row({ playKind: 'try', kickKind: 'try_kick', resultType: 'try_good', down: null }),
    ]);
    const t = tableOf(c);
    expect(t.fourth[1]).toEqual([1, 1]);
    expect(t.fourth[0]).toEqual([0, 1]);
    expect(t.third[6]).toEqual([1, 1]);
    expect(t.fieldGoal[3]).toEqual([1, 1]);
    expect(t.puntEnd[2]).toEqual([22, 1]);
    expect(t.kickTry).toEqual([1, 1]);
    expect(tableOf(mergeCounts(c, c)).fourth[1]).toEqual([1, 2]);
  });
});
