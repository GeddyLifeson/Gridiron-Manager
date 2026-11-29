// AI-to-AI pick trades during the draft (C7.2.3, K7.3; thread "Add AI draft trades and FA moves"). Before an AI
// club makes its pick, a club picking later whose top player stands well above what its own slot should bring,
// and who would likely be gone before that slot, offers to move up; the club on the clock takes it when its own
// board holds several players it grades alike (it loses little by moving down) and the chart pays it the
// general manager's premium. The package is the buyer's own pick plus its next picks, this year's first and
// then future years' (C7.2.1 ledger horizon), until the chart total meets the price. One rule serves the world's
// moves step and the live draft room, so a draft the user watches trades like one he does not. Decisions
// DT-01 to DT-05 in README.md.
//
// Calibration: the count of trades per draft is a real target (F-dmkt-0002: 28 in 2024, Verified; 2023 43,
// 2 of 3; 2026 41, 1 of 3). The binding knob is `goneBeforeFactor`; at 3 a 32-club world drafts 42, 23, 37 and
// 28 trades in four drafts (mean 32.5, inside the real 28 to 43). `DRAFT_TRADES=1` on the test reports it.
import { draft } from '@gm/league';
import type { RuleSet } from '@gm/schema';
import type { LiveWorld } from '../loop/types.ts';
import { param } from './params.ts';

const FIRST = 1;

/** Everything a trade decision reads, fixed for the whole draft (grades do not change while it runs). */
export interface DraftTradeBoard {
  readonly rules: RuleSet;
  readonly order: readonly draft.Selection[];
  readonly chart: draft.PickValueChart;
  /** Each club's whole grade order over the pool, best first (its staff's observed grades, K9). */
  readonly boardOf: (clubId: number) => readonly number[];
  readonly gradeOf: (clubId: number, personId: number) => number;
  /** The public (consensus) order over the pool, best first. */
  readonly consensus: readonly number[];
  /** Clubs that never trade here (the user's club trades in the draft room himself). */
  readonly exclude: ReadonlySet<number>;
}

/** The draft as it stands before selection `at`: which selections are used and which players are gone. */
export interface DraftTradeMoment {
  readonly ledger: draft.PickLedger;
  readonly at: number;
  readonly used: (index: number) => boolean;
  readonly taken: ReadonlySet<number>;
}

/** Tuning (DT-02, DT-03): each a named assumption, calibrated on the count of trades per draft. */
export function tradeParams() {
  return {
    gap: param('draftTrade.moveUpGradeGap'),
    alikeCount: param('draftTrade.moveDownAlikeCount'),
    alikeBand: param('draftTrade.moveDownAlikeBand'),
    premium: param('draftTrade.premium'),
    lookAhead: param('draftTrade.lookAheadPicks'),
    maxPicks: param('draftTrade.maxPicksInPackage'),
    goneFactor: param('draftTrade.goneBeforeFactor'),
  };
}

const ownerOf = (l: draft.PickLedger, pickId: string): number | undefined => draft.pickById(l, pickId)?.ownerClubId;

function firstFree(board: readonly number[], taken: ReadonlySet<number>, skip = 0): number[] {
  const out: number[] = [];
  for (const id of board) {
    if (taken.has(id)) continue;
    out.push(id);
    if (out.length > skip) break;
  }
  return out;
}

/**
 * The trade an AI club behind the selection on the clock proposes and the club on the clock accepts, or null.
 * DT-01: the buyer with the largest gap between his top player and what his own slot should bring trades; ties
 * go to the earlier slot.
 */
export function aiTradeUp(b: DraftTradeBoard, m: DraftTradeMoment, tradeId: string): draft.PickTrade | null {
  const p = tradeParams();
  const sel = b.order[m.at];
  if (!sel || m.used(m.at)) return null;
  const seller = ownerOf(m.ledger, sel.pickId);
  if (seller === undefined || b.exclude.has(seller)) return null;
  // DT-03: the club on the clock moves down only when the top of its board holds several players it grades alike.
  const sellerTop = firstFree(b.boardOf(seller), m.taken, p.alikeCount - FIRST);
  if (sellerTop.length < p.alikeCount) return null;
  if (b.gradeOf(seller, sellerTop[0]!) - b.gradeOf(seller, sellerTop[sellerTop.length - FIRST]!) > p.alikeBand) return null;
  const consensus = b.consensus.filter((id) => !m.taken.has(id));
  const rank = new Map(consensus.map((id, i) => [id, i]));
  const slotOf = new Map(b.order.map((s) => [s.pickId, s.overall]));
  const clubs = m.ledger.clubIds.length;
  const value = (ids: readonly string[]) => draft.offerTotals(b.chart, [], ids.map((id) => draft.pickById(m.ledger, id)!), m.ledger, clubs, b.rules, (id) => slotOf.get(id)).get;
  const price = value([sel.pickId]) * (FIRST + p.premium);
  let best: { buyer: number; gap: number; give: string[] } | null = null;
  const seen = new Set<number>([seller]);
  for (let i = m.at + FIRST; i < b.order.length && i <= m.at + p.lookAhead; i++) {
    if (m.used(i)) continue;
    const buyer = ownerOf(m.ledger, b.order[i]!.pickId);
    if (buyer === undefined || seen.has(buyer) || b.exclude.has(buyer)) continue;
    seen.add(buyer);
    const top = firstFree(b.boardOf(buyer), m.taken)[0];
    if (top === undefined) break;
    const ahead = i - m.at;
    // DT-02: he would likely be gone before the buyer's own slot, and stands well above what that slot brings.
    if ((rank.get(top) ?? Infinity) >= ahead * p.goneFactor) continue;
    const expected = consensus[Math.min(ahead, consensus.length - FIRST)];
    if (expected === undefined) continue;
    const gap = b.gradeOf(buyer, top) - b.gradeOf(buyer, expected);
    if (gap < p.gap || (best && gap <= best.gap)) continue;
    const give = packageFor(b, m, buyer, i, price, p.maxPicks, value);
    if (give) best = { buyer, gap, give };
  }
  if (!best) return null;
  return { id: tradeId, clubs: [best.buyer, seller], firstGives: best.give, secondGives: [sel.pickId] };
}

/** DT-04: the buyer's pick at `from`, then his next open picks this year, then future years', up to the price. */
function packageFor(b: DraftTradeBoard, m: DraftTradeMoment, buyer: number, from: number, price: number, maxPicks: number, value: (ids: readonly string[]) => number): string[] | null {
  const current: string[] = [];
  for (let i = from; i < b.order.length; i++) {
    if (m.used(i)) continue;
    const id = b.order[i]!.pickId;
    if (ownerOf(m.ledger, id) === buyer && !draft.tradeBlock(m.ledger, id, buyer)) current.push(id);
  }
  const future = m.ledger.picks
    .filter((q) => q.year > m.ledger.currentYear && q.ownerClubId === buyer && q.status === 'open' && !draft.tradeBlock(m.ledger, q.id, buyer))
    .sort((x, y) => x.year - y.year || x.round - y.round || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
    .map((q) => q.id);
  const give: string[] = [];
  for (const id of [...current, ...future]) {
    if (give.length >= maxPicks) return null;
    give.push(id);
    if (value(give) >= price) return give;
  }
  return null;
}

/**
 * DT-05 (C7.5.1 rule 2 in spirit, LD-02): the pick value chart from this year's pool. A slot is worth how far the
 * consensus player expected there stands above the first player past the last slot (the replacement a club could
 * still sign undrafted), never below `floorValue` so totals compare.
 */
export function poolChart(consensusGrades: readonly number[], slots: number, floorValue: number): draft.PickValueChart {
  const sorted = [...consensusGrades].sort((a, b) => b - a);
  const floor = sorted[slots] ?? sorted[sorted.length - FIRST] ?? 0;
  const samples = Array.from({ length: slots }, (_, i) => ({ overall: i + FIRST, value: Math.max(floorValue, (sorted[i] ?? floor) - floor + floorValue) }));
  return draft.fitChart(samples, slots);
}

/** `LiveWorld.systemState` key of future picks that changed hands (DT-05). */
export const TRADED_PICKS_KEY = 'draft_picks';

/** Future picks whose owner is not their original club: pick id to owner. Plain data (folded into the world hash). */
export interface TradedPicks { readonly owners: Readonly<Record<string, number>> }

export function tradedPicksOf(world: LiveWorld): TradedPicks {
  return (world.systemState.get(TRADED_PICKS_KEY) as TradedPicks | undefined) ?? { owners: {} };
}

/**
 * DT-05: after a draft, the owners of later years' picks that moved (in this draft or before it) are kept for the
 * drafts to come; picks of this year and earlier are dropped (used). Picks back with their original club are not kept.
 */
export function recordFuturePicks(world: LiveWorld, season: number, ledger: draft.PickLedger): void {
  const owners: Record<string, number> = {};
  for (const [id, owner] of Object.entries(tradedPicksOf(world).owners)) if (yearOfPick(id) > season) owners[id] = owner;
  for (const p of ledger.picks) {
    if (p.year <= season) continue;
    if (p.ownerClubId !== p.originalClubId) owners[p.id] = p.ownerClubId;
    else delete owners[p.id];
  }
  const sorted = Object.fromEntries(Object.entries(owners).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  if (Object.keys(sorted).length === 0 && !world.systemState.has(TRADED_PICKS_KEY)) return;
  world.systemState.set(TRADED_PICKS_KEY, { owners: sorted });
}

/** The draft year of a pick id (`<year>-r<round>-c<club>` for regular picks, C7.2.1). */
function yearOfPick(id: string): number {
  const y = Number(id.slice(0, id.indexOf('-')));
  return Number.isFinite(y) ? y : 0;
}
