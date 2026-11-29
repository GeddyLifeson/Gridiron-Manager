// Call-speed drill (N5.3.1) in a career's coaching school: the deadline follows the play clock, the radio cut-off and
// the call's spoken length; the right section is the box the sheet's own rules open; the drive goes on from the play
// (reference resolver); a session of `callSpeedReps` reps is kept and charted.
import { describe, expect, it } from 'vitest';
import { generation, loop } from '@gm/world';
import { answerSeatCall, callStoreOf, seatCallCard, seatSchoolView, seatTeachingRules } from '../../src/play/index.ts';
import type { CallSheet, SheetEntry } from '../../src/commands/game-calling/sheet.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { param } from '../../src/teaching/params.ts';

function world(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee02', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

const entry = (id: string, kind: 'run' | 'dropback_pass', spokenTenths: number): SheetEntry => ({
  id, label: id, spokenTenths, readiness: 'ready', tags: [], onBand: false, signal: false, replacement: null,
  call: { unit: 'offense', playContentId: null, contentHash: null, kind, personnelCode: '11', formationId: null, strength: null, motionId: null, protectionId: null, tags: [], runDirection: null, shotgun: false, tempo: 'huddle' },
} as unknown as SheetEntry);

const SHEET: CallSheet = {
  id: 'drill', unit: 'offense', boxes: [
    { id: 'third_long', title: '3rd and long', row: 0, col: 0, rule: { downs: [3], distMin: 7 }, entries: [entry('dropback', 'dropback_pass', 20)] },
    { id: 'base', title: 'Base', row: 0, col: 1, rule: null, entries: [entry('inside_zone', 'run', 15), entry('quick_game', 'dropback_pass', 10)] },
  ],
};

describe('call-speed drill (N5.3.1)', () => {
  it('opens on the first snap of a drive at the touchback line and grades time and section', () => {
    const w = world();
    const rules = seatTeachingRules('pro_2026');
    expect(seatCallCard(w, 'pro_2026', rules, null)).toBeNull();
    const c = seatCallCard(w, 'pro_2026', rules, SHEET)!;
    expect(c.situation).toMatchObject({ down: 1, distance: 10, newDrive: true, quarter: 1 });
    expect(c.situation.toGoal).toBe(65);
    // After a change of possession: the 25 s play clock less the 15 s radio cut-off.
    expect(c.windowS).toBe(rules.playClockAfterStoppageS - rules.radioCutoffS);
    const r = answerSeatCall(w, 'pro_2026', rules, SHEET, { boxId: 'base', entryId: 'inside_zone', seconds: 9.2 })!;
    expect(r.correctSection).toBe(true);
    expect(r.deadline).toBeCloseTo(c.windowS - 1.5);
    expect(r.late).toBe(true);
    expect(answerSeatCall(w, 'pro_2026', rules, SHEET, { boxId: 'base', entryId: 'nope', seconds: 1 })).toBeNull();
    const next = seatCallCard(w, 'pro_2026', rules, SHEET)!;
    expect(next.rep).toBe(2);
    expect(next.situation.play).toBe(1);
    // Same save, same play: the drill is seeded.
    const w2 = world();
    expect(answerSeatCall(w2, 'pro_2026', rules, SHEET, { boxId: 'base', entryId: 'inside_zone', seconds: 9.2 })).toEqual(r);
  });

  it('a whole session is kept and charted; calls from the wrong box count against the section share', () => {
    const w = world();
    const rules = seatTeachingRules('college_2026');
    const n = param('callSpeedReps');
    let last = null;
    for (let i = 0; i < n; i++) {
      const c = seatCallCard(w, 'college_2026', rules, SHEET)!;
      const third = c.situation.down === 3 && c.situation.distance >= 7;
      last = answerSeatCall(w, 'college_2026', rules, SHEET, third ? { boxId: 'base', entryId: 'quick_game', seconds: 2 } : { boxId: 'base', entryId: 'quick_game', seconds: 3 });
      if (third) expect(last!.correctSection).toBe(false);
    }
    expect(last!.session).not.toBeNull();
    expect(callStoreOf(w).sessions).toHaveLength(1);
    expect(callStoreOf(w).open).toHaveLength(0);
    expect(seatSchoolView(w, 1, 'college').drills.callSpeed).toEqual([{ session: 1, median: last!.session!.median, worst: last!.session!.worst }]);
  });
});
