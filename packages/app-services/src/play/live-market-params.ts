// Tuning constants of the live draft and the free agent market (C7.2.3, C7.3.1, C8.1.1, C8.2.1, C8.3). No league
// rule lives here: clock lengths, tender amounts, tag rules, classes and dates come from the league rules
// through the draft, market and cap modules, each with its fact row. The values below are behaviour of general
// managers and agents that no public source states; each is a named assumption (status 'starting') that the
// calibration owes a real target for. DECISIONS.md LD-01 to LD-08 and FM-01 to FM-08 say why each exists.
import type { ParamFile } from '@gm/schema';

const p = (name: string, value: number, min: number, max: number, unit: string, leaf: string, constrainedBy: string) => ({
  name, value, min, max, unit, belongsTo: leaf, basis: 'assumption' as const, leaf, constrainedBy, status: 'starting' as const,
});

export const PARAMS: ParamFile = {
  module: 'app-services.live-market',
  version: 'ld.1',
  params: [
    p('live_draft.ai_clock_share', 0.675, 0.05, 1, 'ratio', 'C7.3.1', 'LD-04; F-dmkt-0011 (2026 round 1: 173 min / 32 picks / 8 min clock), F-dmkt-0012 (2025: 0.65), both 1 of 3; test live-draft: AI clubs pick inside their clock'),
    p('live_draft.gm_voice_weight', 0.5, 0, 1, 'ratio', 'M3.6.2', 'LD-07; the holder GM weighs the user voice (until the GM profile reaches the room)'),
    p('live_draft.chart_floor_value', 0.01, 0.0001, 1, 'grade', 'C7.5.1', 'LD-02; every slot keeps a positive value so totals compare'),
    p('live_draft.offer_horizon_picks', 3, 0, 32, 'count', 'C7.2.3', 'LD-06; offers arrive "while the club is near its pick" (C7.2.3 what the user sees)'),
    p('live_draft.offers_max', 3, 1, 10, 'count', 'C7.2.3', 'LD-06; cards on the table at once'),
    p('live_draft.move_up_grade_gap', 0.15, 0, 5, 'grade', 'C7.2.3', 'LD-06; rule 2 "grades well above the pick\'s expected value"'),
    p('live_draft.move_down_alike_count', 3, 2, 10, 'count', 'C7.2.3', 'LD-06; rule 2 "several players it grades alike"'),
    p('live_draft.move_down_alike_band', 0.05, 0, 5, 'grade', 'C7.2.3', 'LD-06; rule 2 "grades alike"'),
    p('live_draft.ai_offer_premium', 0.05, 0, 1, 'ratio', 'C7.2.3', 'LD-05; rule 3 "plus the general manager\'s own habits"'),
    p('live_draft.ai_accept_margin', 0.05, 0, 1, 'ratio', 'C7.2.3', 'LD-05; the price an AI club asks to take a user offer'),
    p('fa_market.max_rounds', 4, 1, 20, 'count', 'C8.3.2', 'FM-04; offers an agent hears before he waits for the market'),
    p('fa_market.concession_per_round', 0.34, 0, 1, 'ratio', 'C8.3.2', 'FM-04; share of the gap from his ask to his floor the agent gives each round'),
    p('fa_market.floor_guarantee_tolerance', 0.1, 0, 1, 'ratio', 'C8.3.2', 'FM-04; how far under his guarantee share an agent still signs'),
  ],
};

export function liveParam(name: string): number {
  const x = PARAMS.params.find((q) => q.name === name);
  if (!x) throw new Error(`live-market: unknown parameter ${name}`);
  return x.value;
}
