// The live draft room and the free agent market as the app's screens see them (thread "Finish the live draft and
// free agent market"; C7.3.1, C7.2.3, C8.1.1, C8.2.1, C8.3, L5.2.1). The offseason desk holds both; these
// functions turn them into the draft room and free agency read models and take the screens' intents back.
// Order of the window follows the league year (C4.2): tags, then the negotiating window, then the league year
// opens and the market runs; the draft comes after the league year has opened (LV-01 in DECISIONS.md).
import type { contracts, turnover } from '@gm/world';
import type { cap, market } from '@gm/league';
import type { DraftOutcome } from '../commands/draft-room/commands.ts';
import type { DraftProspect } from '../read-models/draft-room/model.ts';
import type { DraftRoomView } from '../read-models/draft-room/types.ts';
import { authorityFor } from '../read-models/draft-room/authority.ts';
import type { FreeAgencyView, MarketRow, OwnRow, SheetRow, TagOption, TenderOption } from '../read-models/free-agency/types.ts';
import { contracts as wc, turnover as tv } from '@gm/world';
import type { MarketCtx, MarketPhase, OfferReply, Terms } from './fa-market.ts';
import type { LiveDraftRoom, ProposalAnswer } from './live-draft.ts';
import { clubNamesOf, nameOfPerson, seatGmPower, type SeatDraftArgs } from './offseason-desk.ts';

export interface SeatLiveArgs extends SeatDraftArgs {
  readonly contracts: contracts.ContractsBinding;
}

/** A refusal in the screens' words: the rule, what went wrong, and how to put it right. */
export interface LiveRefusal { readonly ok: false; readonly rule: string; readonly message: string; readonly fix: string }
const refuse = (rule: string, message: string, fix: string): LiveRefusal => ({ ok: false, rule, message, fix });

function marketCtx(a: SeatLiveArgs): MarketCtx {
  return { world: a.world, binding: a.binding, contracts: a.contracts, teamId: a.teamId };
}

function power(a: SeatDraftArgs) { return seatGmPower(a.world, a.teamId, a.userPersonId, a.desk.delegated); }

// ---------------------------------------------------------------------------------------------------------------
// The live draft room

/** The draft room once the draft has started (pick by pick), or null before it starts (the board takes list moves). */
export function seatLiveDraftView(a: SeatLiveArgs): DraftRoomView | null {
  const room = a.desk.liveDraftIfStarted(a.world, a.binding, a.teamId);
  if (!room) return null;
  return liveView(a, room);
}

function liveView(a: SeatLiveArgs, room: LiveDraftRoom): DraftRoomView {
  const w = a.world;
  const grades = tv.gradeContext(w, tv.rosteredSet(w));
  const s = room.state;
  const everyone = [...s.available, ...s.made.flatMap((m) => (m ? [m.personId] : []))];
  const consensus = [...everyone].sort((x, y) => grades.publicGrade(y) - grades.publicGrade(x) || x - y);
  const rank = new Map(consensus.map((id, i) => [id, i + 1]));
  const prospects: DraftProspect[] = everyone.map((id) => ({
    personId: id, name: nameOfPerson(w, id), position: w.people.get(id)?.playing?.position ?? '', school: null,
    // MA-48: grades come from the draft circuit's looks when it reaches the room; until then "not watched" (OD-04).
    grade: null, potential: null, consensusRank: rank.get(id) ?? everyone.length,
  }));
  const mine = a.desk.list('draft', room.season).filter((id) => s.available.includes(id));
  const onBoard = new Set(mine);
  const staff = [...s.available].sort((x, y) => grades.grade(a.teamId, y) - grades.grade(a.teamId, x) || x - y);
  return room.view({ world: w, binding: a.binding, power: power(a) }, prospects, clubNamesOf(w), [...mine, ...staff.filter((id) => !onBoard.has(id))]);
}

/** What the draft room screen may ask of the live draft. */
export type LiveDraftAct =
  | { readonly kind: 'start' }
  | { readonly kind: 'pick'; readonly personId: number }
  | { readonly kind: 'voice'; readonly strength: 'mention' | 'recommend' | 'insist'; readonly personId: number; readonly trade: boolean }
  | { readonly kind: 'silent' }
  | { readonly kind: 'answer_offer'; readonly offerId: string; readonly take: boolean }
  | { readonly kind: 'propose'; readonly withClubId: number; readonly give: readonly string[]; readonly get: readonly string[] }
  | { readonly kind: 'advance' }
  /** The clock always runs (C7.3.1 rule 5): the host passes the seconds that went by on the user's side. */
  | { readonly kind: 'tick'; readonly seconds: number };

export type LiveDraftResult =
  | { readonly ok: true; readonly awaitingUser: boolean; readonly complete: boolean }
  | DraftOutcome
  | ProposalAnswer
  | LiveRefusal;

/**
 * Takes one draft room intent. `start` opens the draft (LV-01: only once the league year has opened, so the market
 * phase must be 'open' at the pro level) and runs it to the user's first moment. Every act that moves the draft
 * runs it on to the next moment the user's club must act (C7.3.1 rule 6).
 */
export function seatLiveDraftAct(a: SeatLiveArgs, act: LiveDraftAct): LiveDraftResult {
  const ctx = { world: a.world, binding: a.binding, power: power(a) };
  if (act.kind === 'start') {
    if (a.desk.liveDraftIfStarted(a.world, a.binding, a.teamId)) return refuse('C7.3.1', 'the draft has already started', 'make your picks in the room');
    const phase = a.desk.market.phase(marketCtx(a));
    if (phase !== 'open') return refuse('C4.2', 'the draft comes after the new league year opens', 'move free agency on until the league year opens');
    const room = a.desk.liveDraft(a.world, a.binding, a.teamId);
    if (!room) return refuse('C7.3.1', 'no draft is coming at this level', 'none');
    const r = room.run(ctx);
    return { ok: true, awaitingUser: r.awaitingUser, complete: room.complete };
  }
  const room = a.desk.liveDraftIfStarted(a.world, a.binding, a.teamId);
  if (!room) return refuse('C7.3.1', 'the draft has not started', 'start the draft first');
  if (room.complete) return refuse('C7.3.1', 'the draft is over', 'none');
  const runOn = (): LiveDraftResult => { const r = room.run(ctx); return { ok: true, awaitingUser: r.awaitingUser, complete: room.complete }; };
  switch (act.kind) {
    case 'tick': room.tick(act.seconds); return runOn();
    case 'advance': return runOn();
    case 'pick': { const r = room.pick(ctx, act.personId); if (!r.ok) return r; return runOn(); }
    case 'voice': return room.voice(ctx, { kind: act.strength, personId: act.personId, trade: act.trade }) ? runOn() : refuse('M4.5.1', 'your voice does not reach this pick', 'speak up before the club\'s next pick');
    case 'silent': return room.voice(ctx, { kind: 'silent' }) ? runOn() : refuse('M4.5.1', 'your voice does not reach this pick', 'none');
    case 'answer_offer': { const r = room.answer(ctx, act.offerId, act.take); if (!r.ok) return r; return runOn(); }
    case 'propose': return room.propose(ctx, act.withClubId, act.give, act.get);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The free agent market

const PHASE_VIEW: Record<MarketPhase, FreeAgencyView['phase']> = { tags: 'before_window', negotiating: 'negotiating_window', open: 'open' };
const TAG_KINDS: readonly cap.TagKind[] = ['franchise_nonexclusive', 'franchise_exclusive', 'transition'];
const point = (cents: number): market.Range => ({ low: cents, mid: cents, high: cents });

/** C8.1.1: who may sign a player now, in the market's own phase. */
function rightsOf(phase: MarketPhase, status: 'free' | 'pending', cls: market.FaClass): { rights: market.Rights; reason: string } {
  if (status === 'free') return { rights: 'any_club', reason: 'free agent' };
  if (phase === 'tags') return { rights: 'prior_club_only', reason: 'his contract runs until the league year opens; his club may still keep him' };
  if (cls === 'exclusive_rights') return { rights: 'prior_club_only', reason: 'exclusive rights free agent: only his club may tender him' };
  if (cls === 'restricted') return { rights: 'offer_sheet', reason: 'restricted free agent: an offer sheet his club may match' };
  return { rights: 'any_club', reason: phase === 'negotiating' ? 'negotiating window: terms may be agreed, not signed, until the league year opens' : 'unrestricted free agent' };
}

function offerView(t: { status: string; lastOffer: Terms | null } | null): MarketRow['offer'] {
  if (!t?.lastOffer) return null;
  const status = t.status === 'agreed' || t.status === 'signed' ? 'accepted' : t.status === 'open' ? 'open' : 'declined';
  return { years: t.lastOffer.years, apyCents: t.lastOffer.apyCents, guaranteedCents: t.lastOffer.apyCents * t.lastOffer.guaranteedYears, status };
}

/** The free agency screen over the window's market (C8; replaces the plain signing list OD-05 at the pro level). */
export function seatMarketView(a: SeatLiveArgs): FreeAgencyView | null {
  const w = a.world;
  if (w.week !== 0 || w.seasons.length === 0 || tv.levelOfTeam(w, a.teamId) !== 'pro') return null;
  const c = marketCtx(a);
  const m = a.desk.market;
  const phase = m.phase(c);
  const names = clubNamesOf(w);
  const own = m.ownExpiring(c);
  const tagsUsed = own.filter((o) => o.kept && (o.kept.how === 'franchise' || o.kept.how === 'franchise_exclusive' || o.kept.how === 'transition')).length;
  const marketRows: MarketRow[] = m.players(c).map((p) => {
    const r = rightsOf(phase, p.status, p.cls);
    const offerSheet = r.rights === 'offer_sheet';
    return {
      personId: p.personId, name: nameOfPerson(w, p.personId), position: p.position, age: p.age,
      priorClubName: p.fromTeamId === null ? '' : names[String(p.fromTeamId)] ?? `Team ${p.fromTeamId}`, cls: p.cls, rights: r.rights, rightsReason: r.reason,
      canSign: phase === 'open' && (r.rights === 'any_club' || offerSheet), offerSheet, tenderLevel: null, grade: { state: 'unwatched' },
      askYears: p.ask.years, askApyCents: point(p.ask.apyCents), askGuaranteeCents: point(p.ask.apyCents * p.ask.guaranteedYears),
      publicSuitors: 0, saysHeWants: null, agentName: null, agentStance: null, offer: offerView(p.talk), agentRead: null,
      // C11.6.2: talks with other clubs' players before the negotiating window are breakable acts (recorded).
      call: { legal: phase !== 'tags' || p.status === 'free', reason: phase === 'tags' && p.status !== 'free' ? 'contact before the negotiating window is tampering' : '', usesWindowCall: false, blockedByAgent: false },
    };
  });
  const ownRows: OwnRow[] = own.map((o) => {
    const tenders: TenderOption[] = (Object.entries(o.tenders) as [market.TenderLevel, number][]).map(([level, salary]) => ({
      level, salaryCents: salary, ok: phase !== 'open', reason: phase === 'open' ? 'tenders are due before the league year begins' : null,
    }));
    const tags: TagOption[] = o.tags ? TAG_KINDS.map((kind) => ({ kind, ok: phase === 'tags' && o.cls === 'unrestricted' && (tagsUsed === 0 || o.kept?.how === tagKey(kind)), reason: phase !== 'tags' ? 'the tag window has closed' : tagsUsed > 0 && o.kept?.how !== tagKey(kind) ? 'one tag per club per year' : null })) : [];
    const person = w.people.get(o.personId);
    const tender = o.kept && (o.kept.how === 'rfa_tender' || o.kept.how === 'erfa_tender')
      ? { level: (Object.entries(o.tenders) as [market.TenderLevel, number][]).find(([, s]) => s === o.kept!.apyCents)?.[0] ?? 'erfa', salaryCents: o.kept.apyCents } : null;
    return {
      personId: o.personId, name: nameOfPerson(w, o.personId), position: o.position, age: person ? tv.ageIn(person, w.date.seasonYear) : 0, cls: o.cls,
      grade: { state: 'unwatched' }, tender, tenders, tags, askYears: o.ask.years, askApyCents: point(o.ask.apyCents),
    };
  });
  const room = m.capRoom(c);
  // OS-03: offer sheets on the user's tendered players, each with the cap test for matching it.
  const clubs = clubNamesOf(w);
  const sheets: SheetRow[] = m.offerSheets(c).map(({ sheet: s, matched }) => ({
    personId: s.personId, name: nameOfPerson(w, s.personId), newClubName: clubs[String(s.bid.newClubId)] ?? `#${s.bid.newClubId}`,
    years: s.bid.years, apyCents: s.bid.apyCents, guaranteedYears: s.bid.guaranteedYears, tenderCents: s.tenderCents, compRound: s.compRound, matched,
    canMatch: s.bid.apyCents <= room + (matched === true ? s.bid.apyCents : s.tenderCents),
  }));
  const committed = marketRows.reduce((s, r) => s + (r.offer && r.offer.status === 'open' ? r.offer.apyCents : 0), 0);
  return {
    clubId: a.teamId, authority: authorityFor(power(a), 'final_say_contracts'), phase: PHASE_VIEW[phase], firstWave: phase !== 'tags',
    mayExecute: phase === 'open', capRoomCents: room, committedCents: committed, roomAfterOffersCents: room - committed,
    rosterCount: (w.rosters.get(a.teamId) ?? []).length, rosterLimit: wc.ruleSetFor(a.contracts, 'pro').num('roster.offseason_limit'), windowCallsUsed: 0, windowCalls: null,
    market: marketRows, own: ownRows, tagsUsed, ...(sheets.length > 0 ? { sheets } : {}),
  };
}

function tagKey(kind: cap.TagKind): turnover.KeptPlayer['how'] {
  return kind === 'franchise_nonexclusive' ? 'franchise' : kind;
}

/** What the free agency screen may ask of the market. */
export type MarketAct =
  | { readonly kind: 'offer'; readonly personId: number; readonly years: number; readonly apyCents: number; readonly guaranteedCents: number }
  | { readonly kind: 'tender'; readonly personId: number; readonly level: string }
  | { readonly kind: 'tag'; readonly personId: number; readonly tag: string }
  | { readonly kind: 'release'; readonly personId: number }
  /** OS-03: match another club's offer sheet on a tendered player, or let him go for the pick. */
  | { readonly kind: 'answer_sheet'; readonly personId: number; readonly match: boolean }
  | { readonly kind: 'advance' };

export type MarketResult = OfferReply | { readonly ok: true; readonly phase?: MarketPhase } | LiveRefusal;

/** Takes one free agency intent (C8.3, C6.4.3, C8.1.1). Contracts need final say on contracts (L5.2.1). */
export function seatMarketAct(a: SeatLiveArgs, act: MarketAct): MarketResult {
  const c = marketCtx(a);
  const m = a.desk.market;
  // The calendar moves whoever holds the contracts field (the window's dates are the league's, C4.2).
  if (act.kind === 'advance') return { ok: true, phase: m.advance(c) };
  if (authorityFor(power(a), 'final_say_contracts').authority !== 'decide') return refuse('L5.2.1', 'contracts are not your call at this club', 'ask the general manager');
  switch (act.kind) {
    case 'offer': {
      const apy = Math.max(1, Math.round(act.apyCents));
      return m.offer(c, act.personId, { apyCents: apy, years: act.years, guaranteedYears: Math.round(act.guaranteedCents / apy) });
    }
    case 'tender': {
      const r = m.tender(c, act.personId, act.level as market.TenderLevel);
      return r.ok ? { ok: true } : r;
    }
    case 'tag': {
      const kind = act.tag === 'franchise_nonexclusive' ? 'franchise' : act.tag;
      if (kind !== 'franchise' && kind !== 'franchise_exclusive' && kind !== 'transition') return refuse('C6.4.3', 'no such tag', 'choose franchise, exclusive franchise or transition');
      const r = m.tag(c, act.personId, kind);
      return r.ok ? { ok: true } : r;
    }
    case 'release': m.release(c, act.personId); return { ok: true };
    case 'answer_sheet': return m.answerSheet(c, act.personId, act.match);
  }
}

