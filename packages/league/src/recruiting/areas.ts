// Recruiting areas (career realism gap 3, facts/college-recruiting-areas.json). Every college assistant
// covers a geographic area on top of his position: a few states, or one slice of a big talent state, with
// the program's home state split among several coaches. The head coach sets the areas and reshuffles them
// when the staff changes; a coach keeps the area he had (his high school coach ties are there). The area
// recruiter is the school's main recruiter for a prospect from his area, and he is credited with the
// signees he lands, which is how his recruiting is judged.
//
// An area is a list of pieces. A piece is a region (home state code from regions.json) or one slice of it:
// `${region}#${part}/${parts}`. A slice is a fixed set of the region's high schools, picked by the high
// school coach's id, so the same school always falls in the same slice and the same coach's area.
import { P } from './params.ts';
import { regionShare } from './pool.ts';
import type { ProgramInfo, Prospect, RecruitingState } from './types.ts';
import regionsJson from './data/regions.json' with { type: 'json' };

const STATES = (regionsJson as unknown as { states: string[] }).states;

/** One staff member's area: piece keys, sorted. */
export type Area = readonly string[];
/** A program's areas: staff id to his area. */
export type AreaMap = Readonly<Record<number, Area>>;

/** Credit for one signee (gap 3: assistants are judged on who they sign). Written when the letter is signed. */
export interface SigneeCredit {
  readonly prospectId: number;
  readonly teamId: number;
  readonly classYear: number;
  /** The school's main recruiter when he signed, or null when the head coach recruited him alone. */
  readonly staffId: number | null;
  /** True when that recruiter covered the prospect's area. */
  readonly inArea: boolean;
  readonly publicStars: number;
  readonly publicRank: number | null;
}

export interface Piece { readonly region: string; readonly part: number; readonly parts: number }

export function pieceKey(p: Piece): string {
  return p.parts === 1 ? p.region : `${p.region}#${p.part}/${p.parts}`;
}

export function parsePiece(key: string): Piece {
  const hash = key.indexOf('#');
  if (hash < 0) return { region: key, part: 0, parts: 1 };
  const [part, parts] = key.slice(hash + 1).split('/').map(Number);
  return { region: key.slice(0, hash), part: part!, parts: parts! };
}

/** Which slice of its region a high school falls in, from its coach's id (stable across classes). */
export function sliceOf(hsCoachId: number, parts: number): number {
  return ((Math.abs(hsCoachId) % parts) + parts) % parts;
}

/** The prospect's high school coach id, or null (a junior college prospect may have none). */
export function hsCoachOf(p: Prospect): number | null {
  return p.circle.find((m) => m.relation === 'hs_coach')?.memberId ?? null;
}

/** True when the piece covers the prospect. A prospect with no high school coach falls in the first slice. */
export function pieceCovers(piece: Piece, p: Prospect): boolean {
  if (piece.region !== p.region) return false;
  if (piece.parts === 1) return true;
  const coach = hsCoachOf(p);
  return (coach === null ? 0 : sliceOf(coach, piece.parts)) === piece.part;
}

/**
 * The pieces a program splits the country into (fact 0006): the home state into `area.homeParts` slices
 * (never more than the recruiters), every other state into as many slices as its talent share needs to stay
 * under `area.pieceShareMax`. Weight is the state's talent share over its slices; home slices weigh more
 * because the program recruits its home state hardest.
 */
export function piecesFor(homeRegion: string, recruiters: number): { key: string; weight: number }[] {
  const out: { key: string; weight: number }[] = [];
  for (const region of STATES) {
    const share = regionShare('ALL' as Parameters<typeof regionShare>[0], region);
    const home = region === homeRegion;
    const parts = home
      ? Math.max(1, Math.min(recruiters, P('area.homeParts')))
      : Math.max(1, Math.min(P('area.maxParts'), Math.ceil(share / P('area.pieceShareMax'))));
    const weight = (share / parts) * (home ? P('area.homeWeight') : 1);
    for (let part = 0; part < parts; part++) out.push({ key: pieceKey({ region, part, parts }), weight });
  }
  return out.sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The head coach's area plan (facts 0001, 0003, 0006, 0007). Every assistant who recruits gets an area.
 * A coach still on staff keeps the pieces he had; a coach with a home region (where he grew up or coached
 * high school) is given the biggest open piece there first; the rest go, biggest first, to the coach with
 * the lightest load. No random draw: the same staff always gets the same plan.
 */
export function planAreas(prog: ProgramInfo, previous: AreaMap | undefined, homeRegionOf?: (staffId: number) => string | undefined): AreaMap {
  const recruiters = prog.staffIds.filter((s) => s !== prog.headCoachId);
  if (recruiters.length === 0) return {};
  const pieces = piecesFor(prog.region, recruiters.length);
  const weightOf = new Map(pieces.map((p) => [p.key, p.weight]));
  const owner = new Map<string, number>();
  const load = new Map<number, number>(recruiters.map((s) => [s, 0]));
  const give = (key: string, staffId: number): void => { owner.set(key, staffId); load.set(staffId, load.get(staffId)! + weightOf.get(key)!); };
  for (const s of recruiters) for (const key of previous?.[s] ?? []) if (weightOf.has(key) && !owner.has(key)) give(key, s);
  if (homeRegionOf) {
    for (const s of recruiters) {
      if ((previous?.[s]?.length ?? 0) > 0) continue;
      const region = homeRegionOf(s);
      const open = region ? pieces.find((p) => !owner.has(p.key) && parsePiece(p.key).region === region) : undefined;
      if (open) give(open.key, s);
    }
  }
  for (const p of pieces) {
    if (owner.has(p.key)) continue;
    let best = recruiters[0]!;
    for (const s of recruiters) if (load.get(s)! < load.get(best)! || (load.get(s) === load.get(best) && s < best)) best = s;
    give(p.key, best);
  }
  const out: Record<number, string[]> = {};
  for (const s of recruiters) out[s] = [];
  for (const [key, s] of owner) out[s]!.push(key);
  for (const s of recruiters) out[s]!.sort();
  return out;
}

function sameStaff(map: AreaMap | undefined, prog: ProgramInfo): boolean {
  if (!map) return false;
  const want = prog.staffIds.filter((s) => s !== prog.headCoachId);
  const have = Object.keys(map).map(Number);
  return have.length === want.length && want.every((s) => map[s] !== undefined);
}

/** A program's areas, re-planned when its staff has changed (fact 0003). Returns the current map. */
export function ensureAreas(state: RecruitingState, prog: ProgramInfo, homeRegionOf?: (staffId: number) => string | undefined): AreaMap {
  const all = (state.areas ??= {});
  const now = all[prog.teamId];
  if (sameStaff(now, prog)) return now!;
  const next = planAreas(prog, now, homeRegionOf);
  all[prog.teamId] = next;
  return next;
}

/**
 * The head coach moves pieces to one assistant (the user's command; fact 0003). Each piece leaves whoever
 * held it. Unknown piece keys are refused, so a typo cannot drop a state from the map.
 */
export function assignPieces(state: RecruitingState, teamId: number, staffId: number, keys: readonly string[]): AreaMap {
  const all = (state.areas ??= {});
  const now: Record<number, string[]> = Object.fromEntries(Object.entries(all[teamId] ?? {}).map(([s, a]) => [Number(s), [...a]]));
  for (const k of keys) {
    const p = parsePiece(k);
    if (!STATES.includes(p.region) || !(p.part >= 0 && p.part < p.parts)) throw new Error(`unknown area piece ${k}`);
  }
  const moving = new Set(keys);
  for (const s of Object.keys(now)) now[Number(s)] = now[Number(s)]!.filter((k) => !moving.has(k));
  now[staffId] = [...new Set([...(now[staffId] ?? []), ...keys])].sort();
  all[teamId] = now;
  return now;
}

/** The staff member whose area covers this prospect at this school, or null. */
export function areaRecruiter(state: RecruitingState, teamId: number, p: Prospect): number | null {
  const map = state.areas?.[teamId];
  if (!map) return null;
  let found: number | null = null;
  for (const [s, area] of Object.entries(map)) {
    if (area.some((k) => pieceCovers(parsePiece(k), p))) { const id = Number(s); if (found === null || id < found) found = id; }
  }
  return found;
}

/** The prospects of a class in one staff member's area: his area board (gap 3), best public rank first. */
export function areaBoard(state: RecruitingState, teamId: number, staffId: number, classYear: number): Prospect[] {
  const area = (state.areas?.[teamId]?.[staffId] ?? []).map(parsePiece);
  if (area.length === 0) return [];
  return Object.values(state.prospects)
    .filter((p) => p.classYear === classYear && area.some((piece) => pieceCovers(piece, p)))
    .sort((a, b) => (a.publicRank ?? Infinity) - (b.publicRank ?? Infinity) || b.publicStars - a.publicStars || a.personId - b.personId);
}

/** Record who gets credit for a signee (called when the letter is signed). */
export function creditSignee(state: RecruitingState, p: Prospect, teamId: number): void {
  const tie = state.ties[`${p.personId}:${teamId}`];
  const staffId = tie?.recruiterId ?? null;
  const inArea = staffId !== null && areaRecruiter(state, teamId, p) === staffId;
  (state.credit ??= {})[p.personId] = { prospectId: p.personId, teamId, classYear: p.classYear, staffId, inArea, publicStars: p.publicStars, publicRank: p.publicRank };
}

/** One staff member's line in a class's recruiting ledger: what he signed, demonstrated, no rating. */
export interface LedgerRow {
  readonly staffId: number;
  /** Signees he was main recruiter for. */
  readonly signees: number;
  /** Of those, from his own area. */
  readonly areaSignees: number;
  /** Prospects from his area the program offered, and how many of them signed with the program. */
  readonly areaOffered: number;
  readonly areaOfferedSigned: number;
  /** Sum of public stars of his signees, and how many were on the published national list. */
  readonly starSum: number;
  readonly ranked: number;
}

/**
 * The class ledger of one program (gap 3: "judged on who he signs"). Rows for every staff member with an
 * area or a credited signee, by staff id. Reads offers as they stand, so call it before the class is dropped.
 */
export function recruitingLedger(state: RecruitingState, teamId: number, classYear: number): LedgerRow[] {
  const rows = new Map<number, { signees: number; areaSignees: number; areaOffered: number; areaOfferedSigned: number; starSum: number; ranked: number }>();
  const row = (s: number) => {
    let r = rows.get(s);
    if (!r) { r = { signees: 0, areaSignees: 0, areaOffered: 0, areaOfferedSigned: 0, starSum: 0, ranked: 0 }; rows.set(s, r); }
    return r;
  };
  for (const s of Object.keys(state.areas?.[teamId] ?? {})) row(Number(s));
  for (const c of Object.values(state.credit ?? {})) {
    if (c.teamId !== teamId || c.classYear !== classYear || c.staffId === null) continue;
    const r = row(c.staffId);
    r.signees += 1; r.starSum += c.publicStars;
    if (c.inArea) r.areaSignees += 1;
    if (c.publicRank !== null) r.ranked += 1;
  }
  const offered = new Set<number>();
  for (const o of state.offers) if (o.teamId === teamId) offered.add(o.prospectId);
  for (const id of offered) {
    const p = state.prospects[id];
    if (!p || p.classYear !== classYear) continue;
    const s = areaRecruiter(state, teamId, p);
    if (s === null) continue;
    const r = row(s);
    r.areaOffered += 1;
    const st = state.status[id];
    if (st && st.teamId === teamId && (st.status === 'signed' || st.status === 'enrolled')) r.areaOfferedSigned += 1;
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([staffId, r]) => ({ staffId, ...r }));
}

/** Drop the credit rows of a class once its ledger has been read. */
export function clearCredit(state: RecruitingState, classYear: number): void {
  if (!state.credit) return;
  for (const [id, c] of Object.entries(state.credit)) if (c.classYear === classYear) delete state.credit[Number(id)];
}

/** For tests and read models: the region list areas are built from. */
export const AREA_REGIONS: readonly string[] = STATES;
