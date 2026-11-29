// Certified head coach week pack (N4.3.2; plans/head-coach-nuance.md item 8): identical tasks from the seed, the
// same result for the same answers, and a seasoned answer sheet beats a novice one on every component.
import { describe, expect, it } from 'vitest';
import { HEAD_COACH_WEEK_PACK_1 as PACK, scoreHeadCoachWeek, type WeekAnswers, type WeekComponent } from '../../src/validation/index.ts';

/** Weighs advisers by their track record, words the remark carefully, keeps his stated standards, backs his QB, makes the right game calls. */
const SEASONED: WeekAnswers = {
  staffAdvice: { fourth_and_2_plan: 'kick', two_point_plan: 'go' },
  remark: { backup_qb_question: 'careful' },
  collision: { '9:rule:901': 'sit', '9:ask:902': 'send_delegate' },
  press: { is_the_starter_safe: 'backs_him' },
  gameManagement: { q1_4th_1_opp45: 'go', q2_4th_6_own30: 'punt', q2_timeout_1_50_ball: 'use', q3_challenge_spot: 'keep', q3_try_down_8: 'two', q4_4th_3_opp38_down4: 'go', q4_accept_holding: 'accept', q4_onside_down_1_2_10: 'kick_deep' },
};

/** Follows the loudest adviser, asks offhand, plays the star, opens a QB competition in the press, plays it safe. */
const NOVICE: WeekAnswers = {
  staffAdvice: { fourth_and_2_plan: 'go', two_point_plan: 'go' },
  remark: { backup_qb_question: 'offhand' },
  collision: { '9:rule:901': 'play', '9:ask:902': 'yes' },
  press: { is_the_starter_safe: 'opens_competition' },
  gameManagement: { q1_4th_1_opp45: 'punt', q2_4th_6_own30: 'go', q2_timeout_1_50_ball: 'save', q3_challenge_spot: 'challenge', q3_try_down_8: 'kick', q4_4th_3_opp38_down4: 'field_goal', q4_accept_holding: 'accept', q4_onside_down_1_2_10: 'onside' },
};

const better = (a: WeekComponent, b: WeekComponent) => (a.lowerIsBetter ? a.value < b.value : a.value > b.value);

describe('head coach week scenario pack', () => {
  it('gives the same result for the same answers (identical tasks from the seed)', () => {
    expect(scoreHeadCoachWeek(PACK, SEASONED)).toEqual(scoreHeadCoachWeek(PACK, SEASONED));
  });

  it('separates a seasoned week from a novice week on every component', () => {
    const s = scoreHeadCoachWeek(PACK, SEASONED).components;
    const n = scoreHeadCoachWeek(PACK, NOVICE).components;
    for (let i = 0; i < s.length; i++) expect(better(s[i]!, n[i]!), s[i]!.id).toBe(true);
    expect(s.find((c) => c.id === 'staff_advice')!.value).toBe(0);
    expect(s.find((c) => c.id === 'game_management')!.value).toBe(0);
  });

  it('marks the people decisions as described, never scored (N3.3.3)', () => {
    const r = scoreHeadCoachWeek(PACK, SEASONED, 2);
    expect(r.attempt).toBe(2);
    for (const id of ['consistency', 'contradictions', 'remark_hours', 'remark_leaks']) expect(r.components.find((c) => c.id === id)!.status).toBe('described');
  });
});
