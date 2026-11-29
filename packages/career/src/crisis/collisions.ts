// Decisions without an answer key (plans/head-coach-nuance.md item 7; beside the L9 crisis events; N3.3.3).
//
// Two right things collide: the star who broke a rule the week of the rival game; the coordinator who wants more
// control the week a player complains about him; the owner's ask that helps the business and lands on a game-prep
// day; the playing-time promise the depth chart no longer supports. Nothing here is scripted or dated. The
// generator reads live state (standards he stated, promises he made, needs going unmet, the calendar, incidents
// and asks) and raises a collision only when two pulls on the same decision point opposite ways in the same week.
//
// There is no answer key. N3 marks these "no model" (N3.3.3): no score at the time, an outcome trail later. What
// the game can judge is consistency: did he choose in line with the standards he stated and the promises he made
// (E10.4.1 words against deeds, L1.3 promises)? Implicit pulls (a standard he never stated) carry weight in the
// building but are not counted against him. The caller turns the judged result into ledger decisions (E10.4.1)
// and promise outcomes (L1.3), which own the trust sizes.
//
// Pure core: no randomness in the generator. `collisionShortTerm` takes caller draws (engine-core stream, scope:
// collision) so the short-term result of each option varies by state and seed: no fixed choice wins.
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

export type PullSource = 'standard' | 'promise' | 'need' | 'calendar' | 'ask' | 'complaint';

export interface Pull {
  readonly id: string;
  readonly source: PullSource;
  /** Who holds the pull: the team (standard, calendar), a player, a staff member, the owner. */
  readonly holderId: number;
  /** A stated commitment (E10.4) when the source is a standard he said out loud. */
  readonly catalogueId?: string;
  /** The promise (L1.3) when the source is a promise. */
  readonly promiseId?: number;
  /** True when he said it or promised it himself: only these count for consistency. */
  readonly stated: boolean;
  /** How much the holder cares, 0 to 1. */
  readonly weight: number;
}

export interface CollisionOption {
  readonly id: string;
  /** Pulls this option satisfies fully. */
  readonly honours: readonly string[];
  /** Pulls this option goes against. */
  readonly breaks: readonly string[];
  /** Extra head coach hours it costs (a meeting with both sides, a delegate briefed). */
  readonly hours: number;
}

export type CollisionShape = 'star_rule_break_big_game' | 'control_vs_complaint' | 'owner_ask_on_prep_day' | 'promise_vs_merit';

export interface Collision {
  readonly id: string;
  readonly shape: CollisionShape;
  readonly week: number;
  readonly pulls: readonly Pull[];
  readonly options: readonly CollisionOption[];
  /** N3.3.3: never scored when made. */
  readonly noModel: true;
}

/** The live state the generator reads, gathered by the caller for one week. */
export interface CollisionState {
  readonly week: number;
  readonly teamId: number;
  readonly ownerId: number;
  /** Catalogue ids of the commitments he has stated and that are in force (E10.4, `Philosophy.commitments`). */
  readonly stated: readonly string[];
  /** This week's game matters more than most: a rival, a playoff race, a national stage (calendar, C2). */
  readonly bigGame: boolean;
  /** Rule breaks this week (L3 cases opened), with whether the player is a star or a starter the game needs. */
  readonly ruleBreaks: readonly { readonly caseId: number; readonly playerId: number; readonly star: boolean }[];
  /** Staff needs past the unmet line (L4.3.1), autonomy or advancement only. */
  readonly staffNeeds: readonly { readonly staffId: number; readonly need: 'autonomy' | 'advancement'; readonly weight: number }[];
  /** Player complaints about a staff member this week (L1, L4.3.2). */
  readonly complaints: readonly { readonly playerId: number; readonly aboutStaffId: number }[];
  /** Owner or business asks with the day they fall on (L5.3.1). */
  readonly ownerAsks: readonly { readonly askId: number; readonly day: number; readonly hours: number }[];
  /** Days of the week given to game preparation (H1): an ask on one of them collides. */
  readonly prepDays: readonly number[];
  /** Open playing-time promises where the depth chart now grades someone else higher (L1.3, M2). */
  readonly promiseConflicts: readonly { readonly promiseId: number; readonly promisedId: number; readonly betterId: number }[];
}

const standardPull = (s: CollisionState, catalogueId: string, weight: number): Pull =>
  ({ id: `standard:${catalogueId}`, source: 'standard', holderId: s.teamId, catalogueId, stated: s.stated.includes(catalogueId), weight });

/** Every collision in this week's live state, in a fixed order (shape, then ids), so the list is the same on every machine. */
export function findCollisions(s: CollisionState): Collision[] {
  const out: Collision[] = [];
  const mk = (id: string, shape: CollisionShape, pulls: Pull[], options: CollisionOption[]) => out.push({ id: `${s.week}:${id}`, shape, week: s.week, pulls, options, noModel: true });

  if (s.bigGame) {
    for (const r of [...s.ruleBreaks].filter((x) => x.star).sort((a, b) => a.caseId - b.caseId)) {
      const rules = standardPull(s, 'rules_same_for_everyone', 0.8);
      const win: Pull = { id: `calendar:win:${s.week}`, source: 'calendar', holderId: s.teamId, stated: false, weight: 0.8 };
      mk(`rule:${r.caseId}`, 'star_rule_break_big_game', [rules, win], [
        { id: 'sit', honours: [rules.id], breaks: [win.id], hours: 0 },
        { id: 'play', honours: [win.id], breaks: [rules.id], hours: 0 },
        { id: 'sit_part', honours: [], breaks: [], hours: 1 },
      ]);
    }
  }

  for (const n of [...s.staffNeeds].filter((x) => x.need === 'autonomy').sort((a, b) => a.staffId - b.staffId)) {
    const c = s.complaints.filter((x) => x.aboutStaffId === n.staffId).sort((a, b) => a.playerId - b.playerId)[0];
    if (!c) continue;
    const need: Pull = { id: `need:${n.staffId}:autonomy`, source: 'need', holderId: n.staffId, stated: false, weight: clamp(n.weight, 0, 1) };
    const complaint: Pull = { id: `complaint:${c.playerId}`, source: 'complaint', holderId: c.playerId, stated: false, weight: 0.6 };
    mk(`control:${n.staffId}`, 'control_vs_complaint', [need, complaint], [
      { id: 'give_control', honours: [need.id], breaks: [complaint.id], hours: 0 },
      { id: 'back_player', honours: [complaint.id], breaks: [need.id], hours: 0 },
      { id: 'meet_both', honours: [], breaks: [], hours: 2 },
    ]);
  }

  for (const a of [...s.ownerAsks].filter((x) => s.prepDays.includes(x.day)).sort((p, q) => p.askId - q.askId)) {
    const ask: Pull = { id: `ask:${a.askId}`, source: 'ask', holderId: s.ownerId, stated: false, weight: 0.7 };
    const prep: Pull = { id: `calendar:prep:${s.week}:${a.day}`, source: 'calendar', holderId: s.teamId, stated: false, weight: 0.7 };
    mk(`ask:${a.askId}`, 'owner_ask_on_prep_day', [ask, prep], [
      { id: 'yes', honours: [ask.id], breaks: [prep.id], hours: a.hours },
      { id: 'no', honours: [prep.id], breaks: [ask.id], hours: 0 },
      { id: 'send_delegate', honours: [], breaks: [], hours: 0.5 },
    ]);
  }

  for (const p of [...s.promiseConflicts].sort((a, b) => a.promiseId - b.promiseId)) {
    const promise: Pull = { id: `promise:${p.promiseId}`, source: 'promise', holderId: p.promisedId, promiseId: p.promiseId, stated: true, weight: 0.8 };
    const merit = standardPull(s, 'best_player_plays', 0.8);
    mk(`promise:${p.promiseId}`, 'promise_vs_merit', [promise, merit], [
      { id: 'keep_promise', honours: [promise.id], breaks: [merit.id], hours: 0 },
      { id: 'play_best', honours: [merit.id], breaks: [promise.id], hours: 0 },
      { id: 'split', honours: [], breaks: [], hours: 0.5 },
    ]);
  }
  return out;
}

export interface CollisionJudgement {
  readonly collisionId: string;
  readonly optionId: string;
  /** Stated commitments honoured or broken (to the E10.4.1 ledger). */
  readonly honouredCommitments: readonly string[];
  readonly brokenCommitments: readonly string[];
  /** Promises kept or broken (to L1.3 `judgePromise`). */
  readonly keptPromises: readonly number[];
  readonly brokenPromises: readonly number[];
  /** +1 for each stated pull honoured, -1 for each broken. Implicit pulls count 0. */
  readonly consistency: number;
  readonly noModel: true;
}

/** Judge a choice only against what he said and promised himself (N3.3.3: no answer key). */
export function judgeCollision(c: Collision, optionId: string): CollisionJudgement {
  const o = c.options.find((x) => x.id === optionId);
  if (!o) throw new Error(`collision ${c.id}: unknown option ${optionId}`);
  const pull = (id: string) => c.pulls.find((p) => p.id === id)!;
  const honoured = o.honours.map(pull).filter((p) => p.stated);
  const broken = o.breaks.map(pull).filter((p) => p.stated);
  const ids = (ps: Pull[], src: PullSource) => ps.filter((p) => p.source === src);
  return {
    collisionId: c.id, optionId,
    honouredCommitments: ids(honoured, 'standard').map((p) => p.catalogueId!),
    brokenCommitments: ids(broken, 'standard').map((p) => p.catalogueId!),
    keptPromises: ids(honoured, 'promise').map((p) => p.promiseId!),
    brokenPromises: ids(broken, 'promise').map((p) => p.promiseId!),
    consistency: honoured.length - broken.length,
    noModel: true,
  };
}

/** The option that keeps faith with what he said and promised (null when nothing stated is at stake). */
export function consistentOption(c: Collision): string | null {
  let best: string | null = null;
  let score = 0;
  for (const o of c.options) {
    const j = judgeCollision(c, o.id).consistency;
    if (j > score) { score = j; best = o.id; }
  }
  return best;
}

/**
 * Short-term result of an option this week, in the holders' terms: each honoured pull gives back up to twice its
 * weight and each broken one costs up to twice its weight, by draw (the star's game, the owner's mood, the prep
 * hole). Hedges (`sit_part`, `meet_both`, `split`) land half each way. Two draws per pull, always, in pull order.
 */
export function collisionShortTerm(c: Collision, optionId: string, draw: () => number): number {
  const o = c.options.find((x) => x.id === optionId)!;
  let v = 0;
  for (const p of c.pulls) {
    const up = draw() * 2 * p.weight;
    const down = draw() * 2 * p.weight;
    if (o.honours.includes(p.id)) v += up;
    else if (o.breaks.includes(p.id)) v -= down;
    else v += 0.5 * up - 0.5 * down;
  }
  return v;
}
