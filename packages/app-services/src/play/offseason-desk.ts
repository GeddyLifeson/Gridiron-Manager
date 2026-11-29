// The user's offseason lists (C7, C8, M3.6.2, L5.2.1; audit item 7, draft room and free agency). After the
// season point the world sits at week 0 of the new season and its `moves` step (free agency, the draft, the
// undrafted, the cutdown) runs on the first weekly pass. Until the user steps the week, the draft room and the
// free agency screens are live: he orders his draft board and his signing list here, and the world's front
// office reads them for his club through `gmPolicy({ user })` when the step runs.
//
// Who decides follows the club's power arrangement (L5.2.1, `clubPower`): with final say on the field the
// user's list is the club's (the first legal name is the choice); without it his list is a voice the holder's
// general manager blends at his coach voice weight (M3.6.2 rule 2). A field he delegated is the personnel
// man's alone. Decisions OD-01 to OD-04 in DECISIONS.md.
import { draft } from '@gm/league';
import type { gm } from '@gm/front-office';
import { turnover, type loop } from '@gm/world';
import type { bosses } from '@gm/career';
import { authorityFor, type Authority } from '../read-models/draft-room/authority.ts';
import { buildDraftRoomView, type DraftProspect } from '../read-models/draft-room/model.ts';
import type { DraftRoomView } from '../read-models/draft-room/types.ts';
import { clubPower, userHeadsClub } from './team-roster-moves.ts';
import { circuitGradeCell, staffDraftVoice } from './draft-circuit.ts';
import { FreeAgentMarket, type FaMarketSave } from './fa-market.ts';
import { LiveDraftRoom, type LiveDraftSave } from './live-draft.ts';

export interface OffseasonDeskSave {
  readonly version: 1 | 2;
  readonly season: number;
  readonly draftBoard: readonly number[];
  readonly signings: readonly number[];
  readonly delegated: readonly gm.PowerField[];
  /** Version 2: the free agent market of the window (tags, tenders, talks). */
  readonly market?: FaMarketSave;
  /** Version 2: the draft run live in the draft room this league year. */
  readonly liveDraft?: LiveDraftSave | null;
}

export type OffseasonList = 'draft' | 'signings';

const GM_HOLDER: Readonly<Record<bosses.Holder, gm.Holder>> = {
  head_coach: 'head_coach', general_manager: 'general_manager', owner: 'owner', executive: 'executive',
  // OD-03: a pro club has no athletic director; an unused field falls to the general manager (K7 default).
  athletic_director: 'executive', unused: 'general_manager',
};

/** The seat club's L5.2.1 arrangement as the front office's authority record (handoff mapping: draft, roster, contracts). */
export function seatGmPower(w: loop.LiveWorld, teamId: number, userPersonId: number | null, delegated: ReadonlySet<gm.PowerField> = new Set()): gm.Power {
  const p = clubPower(w, teamId);
  return {
    holders: { final_say_draft: GM_HOLDER[p.finalSay.draft], final_say_roster: GM_HOLDER[p.finalSay.roster], final_say_contracts: GM_HOLDER[p.finalSay.contracts] },
    userIsHeadCoach: userHeadsClub(w, teamId, userPersonId),
    delegated,
  };
}

export class OffseasonDesk {
  /** The league year the lists are for; a new year starts them empty. */
  private season = -1;
  private draftBoard: number[] = [];
  private signings: number[] = [];
  private delegatedFields = new Set<gm.PowerField>();
  /** The free agent market of the window (C8): tags, tenders, re-signings and talks with agents. */
  market = new FreeAgentMarket();
  private live: LiveDraftRoom | null = null;
  private liveSave: LiveDraftSave | null = null;

  static restore(save: OffseasonDeskSave): OffseasonDesk {
    if (save.version !== 1 && save.version !== 2) throw new Error(`offseason desk: save version ${String(save.version)} is not supported`);
    const d = new OffseasonDesk();
    d.season = save.season;
    d.draftBoard = [...save.draftBoard];
    d.signings = [...save.signings];
    d.delegatedFields = new Set(save.delegated);
    if (save.market) d.market = FreeAgentMarket.restore(save.market);
    d.liveSave = save.liveDraft ?? null;
    return d;
  }

  save(): OffseasonDeskSave {
    return {
      version: 2, season: this.season, draftBoard: [...this.draftBoard], signings: [...this.signings], delegated: [...this.delegatedFields].sort(),
      market: this.market.save(), liveDraft: this.live?.save() ?? this.liveSave,
    };
  }

  /**
   * C7.3.1: the live draft room of this league year, opened on first use (the draft starts with pick 1 on the
   * clock). Null when no draft is coming at the seat's level.
   */
  /** The live draft room only once the draft has started this league year (opened in the room or restored from a save). */
  liveDraftIfStarted(w: loop.LiveWorld, binding: turnover.TurnoverBinding, teamId: number): LiveDraftRoom | null {
    if (this.live && this.live.season === w.date.seasonYear && this.live.teamId === teamId) return this.live;
    if (this.liveSave && this.liveSave.season === w.date.seasonYear && this.liveSave.teamId === teamId) return this.liveDraft(w, binding, teamId);
    return null;
  }

  liveDraft(w: loop.LiveWorld, binding: turnover.TurnoverBinding, teamId: number): LiveDraftRoom | null {
    if (this.live && this.live.season === w.date.seasonYear && this.live.teamId === teamId) return this.live;
    if (this.liveSave && this.liveSave.season === w.date.seasonYear && this.liveSave.teamId === teamId) {
      this.live = LiveDraftRoom.restore(this.liveSave, w, binding);
      this.liveSave = null;
      if (this.live) return this.live;
    }
    this.live = LiveDraftRoom.open(w, binding, teamId);
    return this.live;
  }

  private forYear(season: number): void {
    if (season === this.season) return;
    this.season = season;
    this.draftBoard = [];
    this.signings = [];
  }

  list(which: OffseasonList, season: number): readonly number[] {
    this.forYear(season);
    return which === 'draft' ? this.draftBoard : this.signings;
  }

  /** Replaces a list (the screen's drag order). Duplicates keep their first place. */
  setList(which: OffseasonList, season: number, ids: readonly number[]): void {
    this.forYear(season);
    const clean = [...new Set(ids)];
    if (which === 'draft') this.draftBoard = clean; else this.signings = clean;
  }

  /** Puts a player on a list at `at` (default: the end), or moves him there. */
  place(which: OffseasonList, season: number, personId: number, at?: number): void {
    const cur = this.list(which, season).filter((x) => x !== personId);
    cur.splice(Math.max(0, Math.min(at ?? cur.length, cur.length)), 0, personId);
    this.setList(which, season, cur);
  }

  remove(which: OffseasonList, season: number, personId: number): void {
    this.setList(which, season, this.list(which, season).filter((x) => x !== personId));
  }

  /** L5.2.1: the user hands a field he holds to his personnel man, or takes it back. */
  delegate(field: gm.PowerField, on: boolean): void { if (on) this.delegatedFields.add(field); else this.delegatedFields.delete(field); }
  get delegated(): ReadonlySet<gm.PowerField> { return this.delegatedFields; }

  /** How the user's list counts for a field this year. */
  authority(w: loop.LiveWorld, teamId: number, userPersonId: number | null, field: gm.PowerField): Authority {
    return authorityFor(seatGmPower(w, teamId, userPersonId, this.delegatedFields), field).authority;
  }

  /**
   * The user's lists as the world's front office reads them (turnover `UserBoards`), or null when he has none
   * for this league year. Decide: his order is the club's. Advise: his order is a voice (OD-02 also for a user
   * below head coach, whose views reach the holder through his head coach, M3.6.2 rule 4). Delegated: none.
   */
  boards(w: loop.LiveWorld, teamId: number, userPersonId: number | null): turnover.UserBoards | null {
    const thisYear = this.season === w.date.seasonYear;
    const voice = (order: readonly number[], field: gm.PowerField): turnover.UserVoice | undefined => {
      const a = this.authority(w, teamId, userPersonId, field);
      if (!thisYear || order.length === 0 || a === 'delegated') return undefined;
      return { order, mode: a === 'decide' ? 'decide' : 'advise' };
    };
    const d = voice(this.draftBoard, 'final_say_draft');
    const s = voice(this.signings, 'final_say_roster');
    // The coaching staff's circuit grades (draft-circuit.ts): its board, by the club's draft arrangement.
    const staff = staffDraftVoice(w, teamId);
    // C7.3.1: a draft run live to its end is the draft; the picks that changed hands go with it (C7.2.3).
    const live = this.live && this.live.season === w.date.seasonYear && this.live.teamId === teamId ? this.live : null;
    const ran = live?.complete ? { draftResult: live.result() } : {};
    const owners = live ? live.pickOwners() : {};
    const traded = Object.keys(owners).length > 0 ? { pickOwners: owners } : {};
    // C8, L5.2.1: tags, tenders and agreements bind the club only when the user holds the contracts field.
    const fa = this.authority(w, teamId, userPersonId, 'final_say_contracts') === 'decide' ? this.market.boards(w.date.seasonYear) : {};
    // TM-01: contacts the user made before the window are his own acts, whatever his say on contracts.
    const early = thisYear && this.market.earlyContacts.length > 0 ? { earlyContacts: [...this.market.earlyContacts].sort((a, b) => a - b) } : {};
    if (!d && !s && !staff && Object.keys(ran).length === 0 && Object.keys(traded).length === 0 && Object.keys(fa).length === 0 && Object.keys(early).length === 0) return null;
    return { teamId, ...(d ? { draft: d } : {}), ...(s ? { signings: s } : {}), ...(staff ? { staffDraft: staff } : {}), ...ran, ...traded, ...fa, ...early };
  }
}

export function nameOfPerson(w: loop.LiveWorld, id: number): string {
  const p = w.people.get(id) as { name?: { first?: string; last?: string; suffix?: string | null } } | undefined;
  return [p?.name?.first, p?.name?.last, p?.name?.suffix].filter((x) => !!x).join(' ') || `#${id}`;
}

export function clubNamesOf(w: loop.LiveWorld): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of w.teams as readonly { id: number; name?: string; city?: string }[]) out[String(t.id)] = [t.city, t.name].filter((x) => !!x).join(' ') || `Team ${t.id}`;
  return out;
}

/** OD-04: the public look orders the consensus (media boards, K7.2.1 baseline); the staff's look orders the club's board. */
function ranks(ids: readonly number[], score: (id: number) => number): number[] {
  return [...ids].sort((a, b) => score(b) - score(a) || a - b);
}

export interface SeatDraftArgs {
  readonly world: loop.LiveWorld;
  readonly binding: turnover.TurnoverBinding;
  readonly teamId: number;
  readonly userPersonId: number | null;
  readonly desk: OffseasonDesk;
}

/**
 * The draft room before this year's draft (C7.3.1, M4.5.1): the selection order, the user's held picks, and the
 * board (his list first, then his staff's order over the rest). Null when no draft is coming at the seat's level.
 */
export function seatDraftRoomView(a: SeatDraftArgs): DraftRoomView | null {
  const w = a.world;
  const level = turnover.levelOfTeam(w, a.teamId);
  const pre = turnover.draftPreview(w, a.binding, level);
  if (!pre) return null;
  const state = draft.openDraft({ ledger: pre.ledger, order: pre.selections, pool: pre.pool, userClubId: a.teamId, startSec: 0 }, pre.rules);
  const grades = turnover.gradeContext(w, turnover.rosteredSet(w), { prospects: pre.pool, circuitTeams: turnover.draftingClubs(w, a.binding) });
  const consensus = ranks(pre.pool, (id) => grades.publicGrade(id));
  const consensusRank = new Map(consensus.map((id, i) => [id, i + 1]));
  const staff = ranks(pre.pool, (id) => grades.grade(a.teamId, id));
  const mine = a.desk.list('draft', pre.season).filter((id) => pre.pool.includes(id));
  const onBoard = new Set(mine);
  const prospects: DraftProspect[] = pre.pool.map((id) => ({
    personId: id, name: nameOfPerson(w, id), position: w.people.get(id)?.playing?.position ?? '', school: null,
    // MA-48: the staff's observed grade from its pro days and workouts (draft circuit); "not watched" otherwise.
    grade: circuitGradeCell(w, a.teamId, id, (x) => grades.publicGrade(x)), potential: null, consensusRank: consensusRank.get(id) ?? pre.pool.length,
  }));
  return buildDraftRoomView({
    clubId: a.teamId, state, rules: pre.rules, power: seatGmPower(w, a.teamId, a.userPersonId, a.desk.delegated), clubNames: clubNamesOf(w),
    prospects, board: [...mine, ...staff.filter((id) => !onBoard.has(id))], needs: [], offers: [], chart: { values: [] }, insistsMade: 0, stance: null,
  });
}

/** One line of the user's signing list or the market (C8): public facts only, no value or price number of the staff's. */
export interface SigningLine {
  readonly personId: number;
  readonly name: string;
  readonly position: string;
  readonly age: number;
  /** His place on the user's list (1 first), or null when not on it. */
  readonly listed: number | null;
  /** A pending free agent (C8.1.1): the club he is still under contract with, which may keep him; null when he is free. */
  readonly pendingFrom: string | null;
}

export interface SeatSigningsView {
  readonly season: number;
  readonly authority: Authority;
  readonly market: readonly SigningLine[];
  readonly list: readonly SigningLine[];
}

/** The free agents the coming `moves` pass offers, and the user's signing list (C8, L5.2.1 roster field). */
export function seatSigningsView(a: SeatDraftArgs): SeatSigningsView | null {
  const w = a.world;
  if (w.week !== 0 || w.seasons.length === 0 || turnover.levelOfTeam(w, a.teamId) !== 'pro') return null;
  const season = w.date.seasonYear;
  const fa = turnover.freeAgentPreview(w);
  // Pending free agents of other clubs: listed now, signed only if their club lets them walk when the pass runs.
  const pending = new Map(turnover.pendingFreeAgents(w, a.binding).filter((p) => p.teamId !== a.teamId).map((p) => [p.personId, p.teamId]));
  const names = clubNamesOf(w);
  const mine = a.desk.list('signings', season);
  const at = new Map(mine.map((id, i) => [id, i + 1]));
  const line = (id: number): SigningLine => {
    const p = w.people.get(id);
    const from = pending.get(id);
    return {
      personId: id, name: nameOfPerson(w, id), position: p?.playing?.position ?? '', age: p ? turnover.ageIn(p, season) : 0, listed: at.get(id) ?? null,
      pendingFrom: from === undefined ? null : names[String(from)] ?? `Team ${from}`,
    };
  };
  const open = new Set([...fa, ...pending.keys()]);
  return {
    season, authority: a.desk.authority(w, a.teamId, a.userPersonId, 'final_say_roster'),
    market: [...open].sort((x, y) => x - y).map(line), list: mine.filter((id) => open.has(id)).map(line),
  };
}
