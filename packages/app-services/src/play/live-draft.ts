// The draft run live, pick by pick (C7.3.1, C7.2.3, C7.5.1, M4.5.1; thread "Run a live draft and real free agent
// market"). The offseason window opens the world's draft as a league draft event (G-34): the same order, ledger
// and pool the world's `moves` step would use. AI clubs pick between the user's picks on their own boards, the
// clock always runs, offers to move up or down arrive as the user's pick nears, and the user may propose pick
// trades himself when he holds the draft field. When the draft ends its every selection goes back to the world
// (turnover `UserBoards.draftResult`) and the moves step takes it as the draft; picks that changed hands, this
// year's or later years', follow in `pickOwners`. Decisions LD-01 to LD-08 in DECISIONS.md.
import type { RuleSet } from '@gm/schema';
import { draft } from '@gm/league';
import type { gm } from '@gm/front-office';
import { turnover, type loop } from '@gm/world';
import { advanceDraft, answerOffer, makePick, stateVoice, type DraftContext, type DraftOutcome } from '../commands/draft-room/commands.ts';
import { authorityFor } from '../read-models/draft-room/authority.ts';
import { buildDraftRoomView, ownerOfSelection, type DraftOffer, type DraftProspect } from '../read-models/draft-room/model.ts';
import type { DraftRoomView } from '../read-models/draft-room/types.ts';
import { liveParam } from './live-market-params.ts';

/** Seconds in a day: draft days follow each other (C4.2.5; F-league-0115, F-league-0116). */
const DAY_SEC = 86_400;
const FIRST = 1;

export interface LiveDraftSave {
  readonly version: 1;
  readonly season: number;
  readonly teamId: number;
  readonly state: draft.DraftState;
  readonly offers: readonly DraftOffer[];
  readonly offerSeq: number;
  readonly answered: readonly string[];
  readonly insistsMade: number;
  readonly stance: draft.UserStance | null;
}

/** A pick trade the user proposed and how the other club answered (C7.2.3). */
export type ProposalAnswer =
  | { readonly ok: true; readonly accepted: true; readonly state: draft.DraftState }
  | { readonly ok: true; readonly accepted: false; readonly reason: 'value' | 'not_yours' }
  | { readonly ok: false; readonly rule: string; readonly message: string; readonly fix: string };

interface Ctx {
  readonly world: loop.LiveWorld;
  readonly binding: turnover.TurnoverBinding;
  readonly power: gm.Power;
}

/** LD-02: the pick value chart from this year's pool (the world's DT-05 chart, so the room and the world price alike). */
export function poolChart(consensusGrades: readonly number[], slots: number): draft.PickValueChart {
  return turnover.poolChart(consensusGrades, slots, liveParam('live_draft.chart_floor_value'));
}

export class LiveDraftRoom {
  private constructor(
    readonly season: number,
    readonly teamId: number,
    private s: draft.DraftState,
    private readonly rules: RuleSet,
    private offersOpen: DraftOffer[],
    private offerSeq: number,
    private answered: Set<string>,
    private insists: number,
    private stance: draft.UserStance | null,
  ) {}

  /** Opens this year's draft as the moves step would run it, or null when no draft is coming at the seat's level. */
  static open(world: loop.LiveWorld, binding: turnover.TurnoverBinding, teamId: number): LiveDraftRoom | null {
    const pre = turnover.draftPreview(world, binding, turnover.levelOfTeam(world, teamId));
    if (!pre || pre.selections.length === 0 || pre.pool.length === 0) return null;
    const state = draft.openDraft({ ledger: pre.ledger, order: pre.selections, pool: pre.pool, userClubId: teamId, startSec: 0 }, pre.rules);
    return new LiveDraftRoom(pre.season, teamId, state, pre.rules, [], 0, new Set(), 0, null);
  }

  static restore(save: LiveDraftSave, world: loop.LiveWorld, binding: turnover.TurnoverBinding): LiveDraftRoom | null {
    if (save.version !== 1) throw new Error(`live draft: save version ${String(save.version)} is not supported`);
    const pre = turnover.draftPreview(world, binding, turnover.levelOfTeam(world, save.teamId));
    if (!pre || pre.season !== save.season) return null;
    return new LiveDraftRoom(save.season, save.teamId, save.state, pre.rules, [...save.offers], save.offerSeq, new Set(save.answered), save.insistsMade, save.stance);
  }

  save(): LiveDraftSave {
    return {
      version: 1, season: this.season, teamId: this.teamId, state: this.s, offers: [...this.offersOpen], offerSeq: this.offerSeq,
      answered: [...this.answered].sort(), insistsMade: this.insists, stance: this.stance,
    };
  }

  get state(): draft.DraftState { return this.s; }
  get complete(): boolean { return draft.isComplete(this.s); }
  get offers(): readonly DraftOffer[] { return this.offersOpen; }

  private dctx(c: Ctx): DraftContext { return { clubId: this.teamId, state: this.s, rules: this.rules, power: c.power }; }

  private grades(c: Ctx) { return turnover.gradeContext(c.world, turnover.rosteredSet(c.world)); }

  /** LD-03: each club's board is its own staff's grade order over the players left (observed grades, K9). */
  private boardFor(c: Ctx) {
    const g = this.grades(c);
    return (clubId: number, _round: number, available: readonly number[]): gm.BoardRow[] =>
      [...available].sort((a, b) => g.grade(clubId, b) - g.grade(clubId, a) || a - b).map((personId, i) => ({ personId, score: g.grade(clubId, personId), value: g.grade(clubId, personId), rank: i + FIRST }));
  }

  /** The chart for this draft (LD-02). */
  chart(c: Ctx): draft.PickValueChart {
    const g = this.grades(c);
    return poolChart(this.s.available.concat(this.s.made.flatMap((m) => (m ? [m.personId] : []))).map((id) => g.publicGrade(id)), this.s.order.length);
  }

  /**
   * C7.3.1 rule 6: runs the draft until the user's club must act or the draft ends. AI clubs pick in the time they
   * take (LD-04); the user's club with final say waits for him, and after his clock runs out his personnel man fills
   * the slot. Offers for the user's next pick are refreshed afterwards (C7.2.3 rules 2 and 3).
   */
  run(c: Ctx): { readonly awaitingUser: boolean } {
    const r = advanceDraft(this.dctx(c), {
      boardFor: this.boardFor(c),
      thinkSec: this.thinkSec(),
      dayStartSec: (day) => (day - FIRST) * DAY_SEC,
      stance: this.stance,
      gmVoiceWeight: liveParam('live_draft.gm_voice_weight'),
      insistsMade: this.insists,
      beforePick: this.aiTrades(c),
    });
    if (this.stance !== null && r.state.log.length > this.s.log.length) this.stance = null;
    this.s = r.state;
    this.refreshOffers(c);
    return { awaitingUser: r.awaitingUser };
  }

  /**
   * LD-09 (DT-01): AI clubs trade among themselves as each selection comes on the clock, by the world's rule, so a
   * draft the user watches trades like the world's. The user's club is never a party (his offers are LD-06's).
   */
  private aiTrades(c: Ctx): (s: draft.DraftState) => draft.DraftState {
    const g = this.grades(c);
    const pool = this.s.available.concat(this.s.made.flatMap((m) => (m ? [m.personId] : [])));
    const consensus = [...pool].sort((a, b) => g.publicGrade(b) - g.publicGrade(a) || a - b);
    const boards = new Map<number, number[]>();
    const board: turnover.DraftTradeBoard = {
      rules: this.rules, order: this.s.order, consensus, chart: this.chart(c),
      gradeOf: (club, id) => g.grade(club, id),
      boardOf: (club) => {
        let x = boards.get(club);
        if (!x) { x = [...pool].sort((a, b) => g.grade(club, b) - g.grade(club, a) || a - b); boards.set(club, x); }
        return x;
      },
      exclude: new Set([this.teamId]),
    };
    return (s) => {
      const at = s.onClock;
      if (at === null) return s;
      const taken = new Set(s.made.flatMap((m) => (m ? [m.personId] : [])));
      const t = turnover.aiTradeUp(board, { ledger: s.ledger, at, used: (k) => s.made[k] !== null, taken }, `a${this.season}-${at}`);
      if (!t) return s;
      const r = draft.tradeDuringDraft(s, t, s.nowSec, this.rules);
      return r.ok ? r.state : s;
    };
  }

  /** LD-04: an AI club takes this share of its pick clock (the middle rounds' clock as the measure). */
  private thinkSec(): number {
    return Math.round(draft.clockLimitSec(Math.max(FIRST, this.s.order[this.s.onClock ?? 0]?.round ?? FIRST), this.rules) * liveParam('live_draft.ai_clock_share'));
  }

  /** The clock always runs (C7.3.1 rule 5): the host moves draft time forward, then calls `run`. */
  tick(seconds: number): void {
    this.s = draft.advance(this.s, this.s.nowSec + Math.max(0, seconds), this.rules);
  }

  /** The user files his pick (final say only, L5.2.1). */
  pick(c: Ctx, personId: number): DraftOutcome {
    const r = makePick(this.dctx(c), personId, this.s.nowSec);
    if (r.ok && r.kind === 'filed') { this.s = r.state; this.offersOpen = []; }
    return r;
  }

  /** M4.5.1: without final say the user's stance for the club's next pick (mention, recommend, insist, silent). */
  voice(c: Ctx, stance: draft.UserStance): boolean {
    const r = stateVoice(this.dctx(c), stance);
    if (!r.ok) return false;
    this.stance = r.stance;
    if (stance.kind === 'insist') this.insists++;
    return true;
  }

  /** C7.2.3: take or refuse an offer on the table. */
  answer(c: Ctx, offerId: string, take: boolean): DraftOutcome {
    const offer = this.offersOpen.find((o) => o.id === offerId);
    if (!offer) return { ok: false, rule: 'C7.2.3', message: 'that offer is no longer on the table', fix: 'answer an offer still shown' };
    const r = answerOffer(this.dctx(c), offer, take, this.s.nowSec);
    this.answered.add(offerId);
    this.offersOpen = this.offersOpen.filter((o) => o.id !== offerId);
    if (r.ok && r.kind === 'filed') {
      this.s = r.state;
      // Picks that moved invalidate the other offers that named them.
      if (take) this.offersOpen = this.offersOpen.filter((o) => [...o.theyGive, ...o.theyGet].every((id) => draft.pickById(this.s.ledger, id)?.ownerClubId === (o.theyGive.includes(id) ? o.withClubId : this.teamId)));
    }
    return r;
  }

  /**
   * C7.2.3 (user with draft say makes offers himself): the other club's general manager takes a trade when the
   * chart value he gets beats what he gives by his asking margin (LD-05); otherwise he says no.
   */
  propose(c: Ctx, withClubId: number, give: readonly string[], get: readonly string[]): ProposalAnswer {
    if (authorityFor(c.power, 'final_say_draft').authority !== 'decide') return { ok: true, accepted: false, reason: 'not_yours' };
    const chart = this.chart(c);
    const t = this.totals(chart, give, get);
    if (t.receive * (FIRST + liveParam('live_draft.ai_accept_margin')) > t.send) return { ok: true, accepted: false, reason: 'value' };
    const r = draft.tradeDuringDraft(this.s, { id: `u${this.season}-${++this.offerSeq}`, clubs: [this.teamId, withClubId], firstGives: give, secondGives: get }, this.s.nowSec, this.rules);
    if (!r.ok) return r;
    this.s = r.state;
    this.offersOpen = [];
    return { ok: true, accepted: true, state: this.s };
  }

  /** Chart totals with `send` what the user's club gives and `receive` what it gets back. */
  private totals(chart: draft.PickValueChart, give: readonly string[], get: readonly string[]): { send: number; receive: number } {
    const slots = new Map(this.s.order.map((sel) => [sel.pickId, sel.overall]));
    const picks = (ids: readonly string[]) => ids.map((id) => draft.pickById(this.s.ledger, id)).filter((p): p is draft.Pick => !!p);
    const t = draft.offerTotals(chart, picks(give), picks(get), this.s.ledger, this.s.ledger.clubIds.length, this.rules, (id) => slots.get(id));
    return { send: t.give, receive: t.get };
  }

  /** The user's next unused selection index in this draft, or null. */
  private nextUserIndex(): number | null {
    for (let i = 0; i < this.s.order.length; i++) if (this.s.made[i] === null && ownerOfSelection(this.s, i) === this.teamId) return i;
    return null;
  }

  /**
   * C7.2.3 rule 2 (LD-06): while the user's pick is within the offer horizon, a club behind him whose top player
   * stands well above its own slot, and who would likely be gone before that slot, offers to move up; a club
   * ahead of him with several players it grades alike offers to move down. Each offer is priced with the chart
   * plus the general manager's premium (rule 3).
   */
  private refreshOffers(c: Ctx): void {
    this.offersOpen = this.offersOpen.filter((o) => o.theyGet.every((id) => this.unused(id) && draft.pickById(this.s.ledger, id)?.ownerClubId === this.teamId)
      && o.theyGive.every((id) => draft.pickById(this.s.ledger, id)?.ownerClubId === o.withClubId && this.unused(id)));
    const mine = this.nextUserIndex();
    const now = this.s.onClock;
    if (mine === null || now === null || mine - now > liveParam('live_draft.offer_horizon_picks') || this.complete) return;
    const myPick = this.s.order[mine]!.pickId;
    if (this.offersOpen.some((o) => o.theyGet.includes(myPick))) return;
    const chart = this.chart(c);
    const g = this.grades(c);
    const consensus = [...this.s.available].sort((a, b) => g.publicGrade(b) - g.publicGrade(a) || a - b);
    const rank = new Map(consensus.map((id, i) => [id, i]));
    const myValue = this.totals(chart, [myPick], []).send;
    const premium = FIRST + liveParam('live_draft.ai_offer_premium');
    const made: DraftOffer[] = [];
    const clubsSeen = new Set<number>([this.teamId]);
    const unusedOf = (clubId: number, after: number) => this.s.order.map((sel, i) => ({ sel, i })).filter(({ i }) => i > after && this.s.made[i] === null && ownerOfSelection(this.s, i) === clubId);
    // Move up: clubs picking after the user in order.
    for (let i = mine + FIRST; i < this.s.order.length && made.length < liveParam('live_draft.offers_max'); i++) {
      const club = ownerOfSelection(this.s, i);
      if (this.s.made[i] !== null || clubsSeen.has(club)) continue;
      clubsSeen.add(club);
      const top = [...this.s.available].sort((a, b) => g.grade(club, b) - g.grade(club, a) || a - b)[0];
      if (top === undefined) break;
      const expectedAt = consensus[i - now] ?? consensus[consensus.length - FIRST]!;
      const wellAbove = g.grade(club, top) - g.grade(club, expectedAt) >= liveParam('live_draft.move_up_grade_gap');
      const goneBefore = (rank.get(top) ?? Infinity) < i - now;
      if (!wellAbove || !goneBefore) continue;
      // His own pick, then his next unused picks until the chart total meets the user's pick with the premium.
      const own = unusedOf(club, mine).map(({ sel }) => sel.pickId);
      const give: string[] = [];
      for (const id of own) { give.push(id); if (this.totals(chart, [], give).receive >= myValue * premium) break; }
      if (this.totals(chart, [], give).receive < myValue * premium) continue;
      made.push({ id: `o${this.season}-${++this.offerSeq}`, withClubId: club, theyGive: give, theyGet: [myPick] });
    }
    // Move down: clubs picking before the user (between the clock and his slot) with several alike at the top.
    for (let i = now; i < mine && made.length < liveParam('live_draft.offers_max'); i++) {
      const club = ownerOfSelection(this.s, i);
      if (this.s.made[i] !== null || clubsSeen.has(club)) continue;
      clubsSeen.add(club);
      const top = [...this.s.available].sort((a, b) => g.grade(club, b) - g.grade(club, a) || a - b).slice(0, liveParam('live_draft.move_down_alike_count'));
      if (top.length < liveParam('live_draft.move_down_alike_count')) continue;
      if (g.grade(club, top[0]!) - g.grade(club, top[top.length - FIRST]!) > liveParam('live_draft.move_down_alike_band')) continue;
      const theirPick = this.s.order[i]!.pickId;
      const theirValue = this.totals(chart, [], [theirPick]).receive;
      // The user gives his pick plus his next picks until the chart pays the club its premium for moving down.
      const extra = unusedOf(this.teamId, mine).map(({ sel }) => sel.pickId);
      const give = [myPick];
      for (const id of extra) { if (this.totals(chart, give, []).send >= theirValue * premium) break; give.push(id); }
      if (this.totals(chart, give, []).send < theirValue * premium) continue;
      made.push({ id: `o${this.season}-${++this.offerSeq}`, withClubId: club, theyGive: [theirPick], theyGet: give });
    }
    this.offersOpen = [...this.offersOpen, ...made.filter((o) => !this.answered.has(o.id))];
  }

  private unused(pickId: string): boolean {
    const i = this.s.order.findIndex((sel) => sel.pickId === pickId);
    return i < 0 || this.s.made[i] === null;
  }

  /** The draft room view over the live event (C7.3.1, M4.5.1). */
  view(c: Ctx, prospects: readonly DraftProspect[], clubNames: Readonly<Record<string, string>>, board: readonly number[]): DraftRoomView {
    return buildDraftRoomView({
      clubId: this.teamId, state: this.s, rules: this.rules, power: c.power, clubNames, prospects, board, needs: [],
      offers: this.offersOpen, chart: this.chart(c), insistsMade: this.insists, stance: this.stance,
    });
  }

  /** Every selection made, for the world's moves step (`UserBoards.draftResult`). */
  result(): turnover.DraftedSlot[] {
    return draft.draftRights(this.s).map((r) => ({ overall: r.overall, clubId: r.clubId, personId: r.personId }));
  }

  /** Picks whose owner changed in the room, this year's and later years' (`UserBoards.pickOwners`). */
  pickOwners(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const h of this.s.ledger.history) if (h.kind === 'traded') out[h.pickId] = h.toClubId;
    return out;
  }
}
