// The recruiting area screen (career realism gap 3; T4.6.1, facts/college-recruiting-areas.json): who covers
// which states and slices, what each area holds for the class, the states nobody covers, and the user's own
// area board with who recruits each name (area coach and position coach, F-recruiting-area-0002). Everything
// here is the staff's own knowledge: its area map, its board, its offers, and public commitments read through
// `prospectPage` (K9.1.1). The last closed class is shown as counts and a verdict from the exact test
// (career staff/recruiting.ts), never a rating.
import { recruiting } from '@gm/league';
import { gradeView, type NameSource } from './model.ts';
import { param } from './params.ts';
import type { RecruitingVerb, RightButton } from './types.ts';

export interface AreaPieceView {
  readonly key: string;
  readonly region: string;
  /** Slice number from 1 and the number of slices, or 1 of 1 for a whole state. */
  readonly part: number;
  readonly parts: number;
  /** Prospects of the class in this piece. */
  readonly prospects: number;
}

export interface StaffAreaView {
  readonly staffId: number;
  readonly name: string;
  readonly isUser: boolean;
  readonly pieces: readonly AreaPieceView[];
  /** Prospects of the class in his area, the ones the staff has watched, offered, and public commitments and signees to us. */
  readonly prospects: number;
  readonly watched: number;
  readonly offered: number;
  readonly committed: number;
  readonly signed: number;
}

export interface UncoveredRow { readonly region: string; readonly prospects: number }

export interface AreaBoardRow {
  readonly personId: number;
  readonly name: string;
  readonly position: string;
  readonly region: string;
  readonly publicStars: number;
  readonly publicRank: number | null;
  readonly status: 'open' | 'committed' | 'signed';
  /** Committed or signed to us. */
  readonly ours: boolean;
  readonly watched: boolean;
  readonly offered: boolean;
  /** Our main recruiter on him, and the position coach who recruits him too (null when none or the same man). */
  readonly recruiter: string | null;
  readonly positionCoach: string | null;
}

/** A suggested area move and the head coach's answer (RB-05). */
export interface AreaRequestInput {
  readonly id: number;
  readonly teamId: number;
  readonly askedBy: number;
  readonly toStaffId: number;
  readonly pieces: readonly string[];
  readonly day: number;
  readonly answer: 'pending' | 'accepted' | 'declined';
  readonly reason: 'has_ties' | 'no_ties' | 'not_on_staff' | null;
  readonly answeredDay: number | null;
  readonly answeredBy: number | null;
  readonly ties?: readonly ('home' | 'played' | 'coached')[];
}

export interface AreaRequestView {
  readonly id: number;
  readonly askedBy: string;
  readonly toStaff: string;
  readonly pieces: readonly string[];
  readonly day: number;
  readonly answer: 'pending' | 'accepted' | 'declined';
  readonly reason: 'has_ties' | 'no_ties' | 'not_on_staff' | null;
  readonly answeredDay: number | null;
  readonly answeredBy: string | null;
  /** On an accepted move, why he has ties there: grew up, played or coached there. */
  readonly ties: readonly ('home' | 'played' | 'coached')[];
}

export interface RecruitingAreasView {
  readonly teamId: number;
  readonly classYear: number;
  /** The user's right over the area plan (the `plan` verb): reassign pieces, suggest it, or only read. */
  readonly assign: RightButton;
  readonly staff: readonly StaffAreaView[];
  /** States with prospects of the class that no area covers, most prospects first. */
  readonly uncovered: readonly UncoveredRow[];
  /** The user's area board, best public rank first; at most `recruitingBoard.rowsMax` rows. */
  readonly myBoard: readonly AreaBoardRow[];
  readonly myBoardTotal: number;
  /** Suggested area moves for this program, newest first; at most `recruitingBoard.rowsMax` rows (RB-05). */
  readonly requests: readonly AreaRequestView[];
}

export interface RecruitingAreasInput {
  readonly state: recruiting.RecruitingState;
  readonly ctx: recruiting.RecruitingContext;
  readonly teamId: number;
  /** The user. */
  readonly staffId: number;
  readonly classYear: number;
  readonly rights: Partial<Record<RecruitingVerb, RightButton>>;
  readonly names: NameSource;
  /** The head coach's inbox of suggested area moves (RB-05); none when left out. */
  readonly requests?: readonly AreaRequestInput[];
}

export function buildRecruitingAreasView(input: RecruitingAreasInput): RecruitingAreasView {
  const { state, teamId, classYear } = input;
  const map = state.areas?.[teamId] ?? {};
  const board = state.boards[teamId];
  const offered = new Set(state.offers.filter((o) => o.teamId === teamId && !o.withdrawn).map((o) => o.prospectId));
  const prospects = Object.values(state.prospects).filter((p) => p.classYear === classYear).sort((a, b) => a.personId - b.personId);
  const pieceCount = new Map<string, number>();
  const staffRows = new Map<number, { prospects: number; watched: number; offered: number; committed: number; signed: number }>();
  const staffIds = Object.keys(map).map(Number).sort((a, b) => a - b);
  for (const s of staffIds) staffRows.set(s, { prospects: 0, watched: 0, offered: 0, committed: 0, signed: 0 });
  const uncovered = new Map<string, number>();
  for (const p of prospects) {
    const s = recruiting.areaRecruiter(state, teamId, p);
    if (s === null) { uncovered.set(p.region, (uncovered.get(p.region) ?? 0) + 1); continue; }
    for (const key of map[s] ?? []) if (recruiting.pieceCovers(recruiting.parsePiece(key), p)) pieceCount.set(key, (pieceCount.get(key) ?? 0) + 1);
    const r = staffRows.get(s);
    if (!r) continue;
    r.prospects++;
    if (gradeView(board?.grades[p.personId] ?? null)) r.watched++;
    if (offered.has(p.personId)) r.offered++;
    const page = recruiting.prospectPage(state, teamId, p.personId);
    if (page && page.publicStatus.teamId === teamId) {
      if (page.publicStatus.kind === 'committed') r.committed++;
      else if (page.publicStatus.kind === 'signed') r.signed++;
    }
  }
  const staff: StaffAreaView[] = staffIds.map((s) => ({
    staffId: s, name: input.names.person(s), isUser: s === input.staffId,
    pieces: (map[s] ?? []).map((key) => {
      const piece = recruiting.parsePiece(key);
      return { key, region: piece.region, part: piece.part + 1, parts: piece.parts, prospects: pieceCount.get(key) ?? 0 };
    }),
    ...staffRows.get(s)!,
  }));
  const mine = recruiting.areaBoard(state, teamId, input.staffId, classYear);
  const myBoard = mine.slice(0, param('recruitingBoard.rowsMax')).map((p): AreaBoardRow => {
    const page = recruiting.prospectPage(state, teamId, p.personId);
    const kind = page?.publicStatus.kind ?? 'open';
    const rec = state.ties[`${p.personId}:${teamId}`]?.recruiterId ?? null;
    const second = recruiting.secondRecruiterOf(input.ctx, teamId, p.position, rec);
    return {
      personId: p.personId, name: input.names.person(p.personId), position: p.position, region: p.region,
      publicStars: p.publicStars, publicRank: p.publicRank, status: kind, ours: kind !== 'open' && page?.publicStatus.teamId === teamId,
      watched: gradeView(board?.grades[p.personId] ?? null) !== null, offered: offered.has(p.personId),
      recruiter: rec === null ? null : input.names.person(rec), positionCoach: second === null ? null : input.names.person(second),
    };
  });
  return {
    teamId, classYear, assign: input.rights.plan ?? 'none', staff,
    uncovered: [...uncovered.entries()].map(([region, n]) => ({ region, prospects: n }))
      .sort((a, b) => b.prospects - a.prospects || (a.region < b.region ? -1 : a.region > b.region ? 1 : 0)),
    myBoard, myBoardTotal: mine.length,
    requests: (input.requests ?? []).filter((r) => r.teamId === teamId).slice().sort((a, b) => b.id - a.id)
      .slice(0, param('recruitingBoard.rowsMax')).map((r): AreaRequestView => ({
        id: r.id, askedBy: input.names.person(r.askedBy), toStaff: input.names.person(r.toStaffId), pieces: [...r.pieces], day: r.day,
        answer: r.answer, reason: r.reason, answeredDay: r.answeredDay, answeredBy: r.answeredBy === null ? null : input.names.person(r.answeredBy), ties: [...(r.ties ?? [])],
      })),
  };
}
