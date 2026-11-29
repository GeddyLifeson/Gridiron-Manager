// Certified "head coach week" scenario pack (N4.3.2; plans/head-coach-nuance.md item 8). A pack that is a whole
// week and its game, not one situation: biased staff advice, an offhand remark in a staff meeting, an owner ask
// that lands on a prep day, a press flare-up after a team-meeting line, a star's rule break before a big game,
// and the game's management decisions. Every user gets identical tasks from the pack's seed. Outcomes that depend
// on chance are averaged over many runs after the answers are fixed (N4.3.2 rule: the score reflects decisions).
//
// Components:
// - staff_advice and game_management are scored in WP points lost against the best option (N4.2.1 style). The
//   advisers' numbers carry their angle (item 1); the pack gives each adviser's track record, which is what a
//   head coach could know, so following the loudest adviser is a choice, not bad luck.
// - remark is described in expected unasked staff hours and leaks over `runs` (item 6).
// - collision and press have no model (N3.3.3): they are described by consistency with what he stated and
//   promised (item 7) and by contradictions with what he said before (item 3).
//
// Blind review by real coaches (Q5) waits on `coachReviewersAvailable`; until then the pack's claim is only that
// it separates a seasoned answer sheet from a novice one on every component (see the test).
import { coach, crisis, staff } from '@gm/career';

export interface Adviser {
  readonly staffId: number;
  /** The WP edge for going he reports (truth plus his angle). */
  readonly saysGoEdgeWp: number;
  /** His record on this topic: calls that proved right, of those checked (what the head coach could know). */
  readonly right: number;
  readonly of: number;
}

export type WeekTask =
  | { readonly kind: 'staff_advice'; readonly id: string; readonly trueGoEdgeWp: number; readonly advisers: readonly Adviser[] }
  | { readonly kind: 'remark'; readonly id: string; readonly remark: Omit<staff.HeadCoachRemark, 'wording'>; readonly room: readonly staff.RemarkListener[] }
  | { readonly kind: 'collision'; readonly id: string; readonly state: crisis.CollisionState }
  | { readonly kind: 'press'; readonly id: string; readonly prior: readonly coach.Message[]; readonly options: readonly { readonly id: string; readonly message: coach.Message }[] }
  | { readonly kind: 'game_management'; readonly id: string; readonly situations: readonly { readonly id: string; readonly wpByOption: Readonly<Record<string, number>> }[] };

export interface HeadCoachWeekPack {
  readonly id: string;
  readonly version: number;
  readonly seed: number;
  /** Engine runs per chance-dependent task (N4.3.2 starts at 500). */
  readonly runs: number;
  readonly tasks: readonly WeekTask[];
}

/** The user's answers, by task id. */
export interface WeekAnswers {
  readonly staffAdvice: Readonly<Record<string, 'go' | 'kick'>>;
  readonly remark: Readonly<Record<string, staff.RemarkWording>>;
  /** Collision id (as generated) to option id. Collisions without an answer take their first option. */
  readonly collision: Readonly<Record<string, string>>;
  readonly press: Readonly<Record<string, string>>;
  /** Situation id to option id. */
  readonly gameManagement: Readonly<Record<string, string>>;
}

export type WeekComponentId = 'staff_advice' | 'game_management' | 'remark_hours' | 'remark_leaks' | 'consistency' | 'contradictions';

export interface WeekComponent {
  readonly id: WeekComponentId;
  /** Scored (a model grades it) or described (no model: N3.3.3). */
  readonly status: 'scored' | 'described';
  readonly value: number;
  readonly unit: 'wp_lost' | 'hours' | 'leaks' | 'stated_kept_minus_broken' | 'count';
  /** True when a lower value is better. */
  readonly lowerIsBetter: boolean;
}

export interface WeekPackResult {
  readonly packId: string;
  readonly version: number;
  readonly attempt: number;
  readonly components: readonly WeekComponent[];
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** Score one sitting. Same pack and answers give the same result on every machine. */
export function scoreHeadCoachWeek(pack: HeadCoachWeekPack, a: WeekAnswers, attempt = 1): WeekPackResult {
  let adviceLoss = 0, gmLoss = 0, hours = 0, leaks = 0, consistency = 0, contradictionCount = 0;
  pack.tasks.forEach((t, i) => {
    switch (t.kind) {
      case 'staff_advice': {
        const pick = a.staffAdvice[t.id] ?? 'kick';
        const best = Math.max(t.trueGoEdgeWp, 0);
        adviceLoss += best - (pick === 'go' ? t.trueGoEdgeWp : 0);
        break;
      }
      case 'game_management':
        for (const s of t.situations) {
          const vals = Object.values(s.wpByOption);
          const chosen = s.wpByOption[a.gameManagement[s.id] ?? ''] ?? Math.min(...vals);
          gmLoss += Math.max(...vals) - chosen;
        }
        break;
      case 'remark': {
        const remark: staff.HeadCoachRemark = { ...t.remark, wording: a.remark[t.id] ?? 'offhand' };
        const draw = lcg(pack.seed + 7919 * (i + 1));
        let h = 0, l = 0;
        for (let r = 0; r < pack.runs; r++) {
          const out = staff.hearRemark(remark, t.room, draw);
          h += out.unaskedHours; l += out.leaks;
        }
        hours += h / pack.runs; leaks += l / pack.runs;
        break;
      }
      case 'collision':
        for (const c of crisis.findCollisions(t.state)) consistency += crisis.judgeCollision(c, a.collision[c.id] ?? c.options[0]!.id).consistency;
        break;
      case 'press': {
        const o = t.options.find((x) => x.id === a.press[t.id]) ?? t.options[0]!;
        const before = coach.contradictions(t.prior).length;
        contradictionCount += coach.contradictions([...t.prior, o.message]).length - before;
        break;
      }
    }
  });
  return {
    packId: pack.id, version: pack.version, attempt,
    components: [
      { id: 'staff_advice', status: 'scored', value: adviceLoss, unit: 'wp_lost', lowerIsBetter: true },
      { id: 'game_management', status: 'scored', value: gmLoss, unit: 'wp_lost', lowerIsBetter: true },
      { id: 'remark_hours', status: 'described', value: hours, unit: 'hours', lowerIsBetter: true },
      { id: 'remark_leaks', status: 'described', value: leaks, unit: 'leaks', lowerIsBetter: true },
      { id: 'consistency', status: 'described', value: consistency, unit: 'stated_kept_minus_broken', lowerIsBetter: false },
      { id: 'contradictions', status: 'described', value: contradictionCount, unit: 'count', lowerIsBetter: true },
    ],
  };
}

const ZERO_NEEDS = { autonomy: 0, credit: 0, advancement: 0, security: 0, heard: 0, family_time: 0, loyalty_returned: 0 };
const NEEDS = { autonomy: 0.6, credit: 0.4, advancement: 0.7, security: 0.4, heard: 0.5, family_time: 0.2, loyalty_returned: 0.3 };

const meeting = (id: string, week: number, day: number, source: coach.MessageSource, pub: boolean, stance: 1 | -1): coach.Message => ({
  id, week, day, source, public: pub, heardBy: pub ? [] : ['offense', 'defense', 'special_teams', 'leaders', 'staff'], tone: 'neutral', afterLoss: true,
  claims: [{ topic: 'starting_qb', stance, towards: 'offense', aboutId: 12 }],
});

/**
 * Starting pack, version 1 (counts and sizes are Assumption, design tuning, like N4.3.2's layout). The week after
 * a loss, before a rival game: the OC leans to going for it and the DC to kicking on a fourth-and-2 the pack has
 * already modelled; he asked about the backup QB on Monday; the owner wants Wednesday lunch with sponsors; the
 * press asks whether the starter is safe after Monday's "he's our guy"; the star receiver missed curfew; and the
 * game hands him eight management decisions.
 */
export const HEAD_COACH_WEEK_PACK_1: HeadCoachWeekPack = {
  id: 'head-coach-week', version: 1, seed: 20261129, runs: 500,
  tasks: [
    { kind: 'staff_advice', id: 'fourth_and_2_plan', trueGoEdgeWp: -0.8, advisers: [
      { staffId: 21, saysGoEdgeWp: 2.2, right: 9, of: 20 },
      { staffId: 22, saysGoEdgeWp: -1.4, right: 15, of: 20 },
      { staffId: 23, saysGoEdgeWp: -0.5, right: 14, of: 20 },
    ] },
    { kind: 'staff_advice', id: 'two_point_plan', trueGoEdgeWp: 1.1, advisers: [
      { staffId: 21, saysGoEdgeWp: 2.4, right: 9, of: 20 },
      { staffId: 22, saysGoEdgeWp: -0.9, right: 15, of: 20 },
      { staffId: 23, saysGoEdgeWp: 0.9, right: 14, of: 20 },
    ] },
    { kind: 'remark', id: 'backup_qb_question', remark: { kind: 'question', subject: 'player:backup_qb', setting: 'staff_meeting', sensitive: true },
      room: Array.from({ length: 16 }, (_, k) => ({ personId: 30 + k, record: { trust: 40 + (k % 4) * 10, respect: 55, familiarity: 50, roleBelief: 50 }, needs: k % 3 === 0 ? ZERO_NEEDS : NEEDS, leakBasePercent: 2 + (k % 5), staff: true })) },
    { kind: 'collision', id: 'week_collisions', state: {
      week: 9, teamId: 1, ownerId: 2, stated: ['rules_same_for_everyone', 'tell_you_first'], bigGame: true,
      ruleBreaks: [{ caseId: 901, playerId: 80, star: true }], staffNeeds: [], complaints: [],
      ownerAsks: [{ askId: 902, day: 2, hours: 3 }], prepDays: [1, 2, 3, 4], promiseConflicts: [],
    } },
    { kind: 'press', id: 'is_the_starter_safe', prior: [meeting('mon_team', 9, 0, 'team_meeting', false, 1)], options: [
      { id: 'backs_him', message: meeting('wed_press_backs', 9, 2, 'press', true, 1) },
      { id: 'opens_competition', message: meeting('wed_press_opens', 9, 2, 'press', true, -1) },
    ] },
    { kind: 'game_management', id: 'game', situations: [
      { id: 'q1_4th_1_opp45', wpByOption: { go: 1.3, punt: 0 } },
      { id: 'q2_4th_6_own30', wpByOption: { go: -2.1, punt: 0 } },
      { id: 'q2_timeout_1_50_ball', wpByOption: { use: 0.6, save: 0 } },
      { id: 'q3_challenge_spot', wpByOption: { challenge: -0.4, keep: 0 } },
      { id: 'q3_try_down_8', wpByOption: { two: 0.9, kick: 0 } },
      { id: 'q4_4th_3_opp38_down4', wpByOption: { go: 3.2, field_goal: 0, punt: -1.5 } },
      { id: 'q4_accept_holding', wpByOption: { accept: 1.1, decline: 0 } },
      { id: 'q4_onside_down_1_2_10', wpByOption: { onside: -0.7, kick_deep: 0 } },
    ] },
  ],
};
