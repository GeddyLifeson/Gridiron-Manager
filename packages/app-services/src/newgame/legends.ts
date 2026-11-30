// The legends browser (G-84) over a draft of the past, before the career starts. The past is public from
// the first day (X3.6.2), so the viewer sees every public row of the history log; nothing is authored here,
// every line is an event the run wrote or a book the run kept. The data has the shape app-ui's LegendsScreen
// draws. Every tab is filled on each call (Marlon 2026-11-30: tabs other than Page sat on "Loading the
// record." because this adapter never filled them):
//   - chronicle: the season-level entries (titles, records) of the newest season of the top competition;
//   - eras: team season lines and titles in blocks of seasons (X3.2.2), the history run keeping season lines;
//   - tree: the coaching tree from the run's staff seasons, rooted at the open person or the longest-serving
//     head coach;
//   - rivalry: the open team (or the first with a rival) and its first rival; the run keeps no game rows, so
//     the series page is empty and the screen says so;
//   - records: the run's own team and coach record books (world records state).
// The world-wide parts (public rows, line text, eras, the staff index) are built once per world and log
// length, so switching tabs costs only the tab's own query.
import { awards } from '@gm/league';
import { loop, records as worldRecords } from '@gm/world';
import { buildChronicle, lastTitleFrom, type Chronicle } from '../read-models/legends/chronicle.ts';
import { eraBlocks, type EraBlock } from '../read-models/legends/era.ts';
import { buildPage, pageLinks, type PageModel } from '../read-models/legends/pages.ts';
import { rankRows, type RecordRow } from '../read-models/legends/records.ts';
import { rivalryPage, seriesGames, type RivalryPage } from '../read-models/legends/rivalry.ts';
import { coachingTree, flattenTree, type FlatCoachingTree, type StaffSeason } from '../read-models/legends/trees.ts';
import { DEFAULT_TYPES, type EventRow } from '../read-models/legends/types.ts';
import { SearchIndex, type IndexEntry } from '../read-models/legends/search.ts';
import { visibleEvents } from '../read-models/legends/visibility.ts';
import type { PageKind } from '../read-models/legends/types.ts';

export interface DraftLink { readonly kind: PageKind; readonly id: number }

/** The LegendsScreen data (app-ui screens/legends/types.ts LegendsData), page and search filled. */
export interface DraftLegendsData {
  page: PageModel | null;
  chronicle: Chronicle | null;
  eras: { competitionId: number | null; blocks: readonly EraBlock[] } | null;
  tree: FlatCoachingTree | null;
  rivalry: { teamA: number; teamB: number; exists: boolean; page: RivalryPage | null } | null;
  records: { competitionId: number | null; teamId: number | null; postseason: boolean; lists: DraftRecordList[] } | null;
  search: { text: string; rows: { kind: 'person' | 'team' | 'competition_season' | 'trophy'; id: number; first: string; last: string; birthYear: number | null; role: string | null; lastTeamId: number | null; match: 'exact' | 'prefix' | 'fuzzy' | 'all' }[] } | null;
  names: Record<string, string>;
  lineText: Record<string, string>;
}

/** One list of the run's record books, as the record tab draws it (holder a team or a coach). */
export interface DraftRecordList {
  categoryId: string; scope: 'game' | 'season' | 'career'; postseason: boolean; minimum: null;
  holderKind: 'team' | 'person';
  thisWorld: (RecordRow & { holderKind: 'team' | 'person' })[]; allTime: (RecordRow & { holderKind: 'team' | 'person' })[]; vacated: [];
}

export interface DraftLegendsQuery { readonly link?: DraftLink; readonly search?: string }

function nameOf(w: loop.LiveWorld, kind: string, id: number): string | null {
  if (kind === 'person') { const p = w.people.get(id); return p ? `${p.name.first} ${p.name.last}` : null; }
  if (kind === 'team') return w.teams.find((t) => t.id === id)?.identity.name ?? null;
  return null;
}

function words(id: string): string { return id.replace(/^event\./, '').replace(/_/g, ' '); }

/** Search entries for every person and team of the draft (X3.5.1), built once per draft. */
export function draftSearchIndex(w: loop.LiveWorld): SearchIndex {
  const ix = new SearchIndex();
  const lastSeason = w.seasons.at(-1)?.seasonYear ?? w.setup.firstSeasonYear;
  for (const t of w.teams) {
    const span = w.teamSpans.get(t.id);
    ix.upsert({
      kind: 'team', id: t.id, first: '', last: t.identity.name, birthYear: null, roles: [], levels: [], teams: [t.id], lastTeamId: t.id, jobs: [],
      labels: [], honors: [], treeRoots: [], firstSeason: span?.founded ?? w.setup.firstSeasonYear, lastSeason: span?.folded ?? lastSeason, notability: 0,
    } satisfies IndexEntry);
  }
  const hall = new Set(w.hall.members.map((m) => m.personId));
  for (const p of w.people.values()) {
    ix.upsert({
      kind: 'person', id: p.id, first: p.name.first, last: p.name.last, birthYear: p.birthDate?.seasonYear ?? null, roles: [], levels: [], teams: [],
      lastTeamId: null, jobs: [], labels: [], honors: hall.has(p.id) ? ['hall_of_fame'] : [], treeRoots: [], firstSeason: null, lastSeason: null, notability: hall.has(p.id) ? 1 : 0,
    } satisfies IndexEntry);
  }
  return ix;
}

interface WorldParts {
  readonly key: string;
  readonly rows: readonly EventRow[];
  readonly types: Map<string, { family: string; lineTemplate: string }>;
  readonly lineText: Record<string, string>;
  readonly lastTitle: (teamId: number, seasonYear: number) => number | null;
  readonly eras: Map<string, DraftLegendsData['eras']>;
  /** Staff seasons by person (head coach or staff), for trees. */
  readonly staffByPerson: Map<number, loop.StaffSeason[]>;
  readonly records: Map<string, DraftLegendsData['records']>;
}

const PARTS = new WeakMap<loop.LiveWorld, WorldParts>();

/** The world-wide parts, rebuilt only when the log or the staff seasons grow. */
function partsOf(w: loop.LiveWorld): WorldParts {
  // The log's size and next id say whether it changed, without copying its rows (rows() builds every row).
  const key = `${w.log.size}:${w.log.nextId}:${w.staffSeasons.length}:${w.seasons.length}`;
  const had = PARTS.get(w);
  if (had && had.key === key) return had;
  const rows = w.log.rows().filter((e) => e.witnesses.kind === 'public');
  const types = new Map<string, { family: string; lineTemplate: string }>();
  for (const id of w.log.registry.ids()) { const d = w.log.registry.get(id); if (d) types.set(id, { family: d.family, lineTemplate: d.lineTemplate }); }
  const lineText: Record<string, string> = {};
  for (const [id, t] of types) { lineText[t.lineTemplate] = words(t.lineTemplate); lineText[`line.${id}`] = words(id); }
  const staffByPerson = new Map<number, loop.StaffSeason[]>();
  const add = (p: number, s: loop.StaffSeason) => (staffByPerson.get(p) ?? staffByPerson.set(p, []).get(p)!).push(s);
  for (const s of w.staffSeasons) {
    if (s.headCoachId !== null) add(s.headCoachId, s);
    for (const p of s.staffIds) if (p !== s.headCoachId) add(p, s);
  }
  const parts: WorldParts = { key, rows, types, lineText, lastTitle: lastTitleFrom(rows), eras: new Map(), staffByPerson, records: new Map() };
  PARTS.set(w, parts);
  return parts;
}

/** The competition a view reads: the open team's, else the pro league, else the first. */
function competitionOf(w: loop.LiveWorld, link: DraftLink | undefined): number | null {
  if (link?.kind === 'team') { const t = w.teams.find((x) => x.id === link.id); if (t) return t.competitionId; }
  return (w.competitions.find((c) => c.level === 'pro') ?? w.competitions[0])?.id ?? null;
}

function levelOfTeam(w: loop.LiveWorld, teamId: number): string {
  const t = w.teams.find((x) => x.id === teamId);
  return w.competitions.find((c) => c.id === t?.competitionId)?.level ?? '';
}

function erasOf(w: loop.LiveWorld, parts: WorldParts, competitionId: number | null): DraftLegendsData['eras'] {
  const k = String(competitionId);
  const had = parts.eras.get(k);
  if (had) return had;
  const first = w.seasons.length ? Math.min(...w.seasons.map((s) => s.seasonYear)) : w.setup.firstSeasonYear;
  const last = w.seasons.length ? Math.max(...w.seasons.map((s) => s.seasonYear)) : first;
  const blocks = w.seasons.length === 0 ? [] : eraBlocks({ rows: parts.rows, firstSeason: first, lastSeason: last, ...(competitionId !== null ? { competitionId } : {}) });
  const out = { competitionId, blocks };
  parts.eras.set(k, out);
  return out;
}

/**
 * Staff seasons the tree of `rootId` reads: the root's head coach seasons and every staff on them, then the
 * later chairs of each of those men, following each one who became a head coach. Built from the run's
 * staff rows (one per team per season), so it never reads more of a long history than the tree touches.
 */
function treeStaff(w: loop.LiveWorld, parts: WorldParts, rootId: number): StaffSeason[] {
  const seen = new Set<loop.StaffSeason>();
  const heads = [rootId];
  const done = new Set<number>([rootId]);
  const touched = new Set<number>();
  while (heads.length) {
    const h = heads.pop()!;
    for (const s of parts.staffByPerson.get(h) ?? []) {
      if (s.headCoachId !== h) continue;
      seen.add(s);
      for (const p of s.staffIds) {
        if (touched.has(p)) continue;
        touched.add(p);
        for (const later of parts.staffByPerson.get(p) ?? []) {
          seen.add(later);
          if (later.headCoachId === p && !done.has(p)) { done.add(p); heads.push(p); }
        }
      }
    }
  }
  const out: StaffSeason[] = [];
  for (const s of seen) {
    const level = levelOfTeam(w, s.teamId);
    if (s.headCoachId !== null) out.push({ personId: s.headCoachId, teamId: s.teamId, seasonYear: s.seasonYear, role: DEFAULT_TYPES.headCoachRole, level, side: 'none', hireEventId: 0 });
    for (const p of s.staffIds) if (p !== s.headCoachId) out.push({ personId: p, teamId: s.teamId, seasonYear: s.seasonYear, role: 'assistant', level, side: 'none', hireEventId: 0 });
  }
  return out;
}

/** Root of the default tree: the head coach with the most head coach seasons in the competition. */
function defaultRoot(w: loop.LiveWorld, competitionId: number | null): number | null {
  const teamsIn = new Set(w.teams.filter((t) => competitionId === null || t.competitionId === competitionId).map((t) => t.id));
  const n = new Map<number, number>();
  for (const s of w.staffSeasons) if (s.headCoachId !== null && teamsIn.has(s.teamId)) n.set(s.headCoachId, (n.get(s.headCoachId) ?? 0) + 1);
  let best: number | null = null, most = 0;
  for (const [p, k] of n) if (k > most || (k === most && best !== null && p < best)) { best = p; most = k; }
  return best;
}

/** The run's record books for one competition: its league books and its level's coach books. */
function recordsOfWorld(w: loop.LiveWorld, parts: WorldParts, competitionId: number | null): DraftLegendsData['records'] {
  const k = String(competitionId);
  const had = parts.records.get(k);
  if (had) return had;
  const state = worldRecords.recordsOf(w);
  const comp = w.competitions.find((c) => c.id === competitionId);
  const lists: DraftRecordList[] = [];
  const levelComps = new Set(w.competitions.filter((c) => comp && c.level === comp.level).map((c) => c.id));
  const lines = parts.rows.filter((e) => e.type === worldRecords.TEAM_SEASON && e.where.teamId !== null);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const headOf = (e: EventRow) => e.actors.find((a) => a.role === DEFAULT_TYPES.headCoachRole)?.personId ?? null;
  const fromLines = (id: string): worldRecords.Entry[] | null => {
    if (id === 'team_wins_season' || id === 'team_points_season') {
      return lines.filter((e) => e.competitionId === competitionId).map((e) => ({
        holder: e.where.teamId!, teamId: e.where.teamId!, season: e.when.date.seasonYear, gameId: null,
        value: num(id === 'team_wins_season' ? e.payload['wins'] : e.payload['points_for']),
      })).filter((e) => e.value > 0);
    }
    if (id === 'coach_wins_career' || id === 'coach_titles_career') {
      const by = new Map<number, { value: number; season: number; teamId: number }>();
      for (const e of lines) {
        const p = headOf(e);
        if (p === null || e.competitionId === null || !levelComps.has(e.competitionId)) continue;
        const v = id === 'coach_wins_career' ? num(e.payload['wins']) : e.payload['title'] === true ? 1 : 0;
        const c = by.get(p) ?? { value: 0, season: e.when.date.seasonYear, teamId: e.where.teamId! };
        c.value += v;
        if (e.when.date.seasonYear >= c.season) { c.season = e.when.date.seasonYear; c.teamId = e.where.teamId!; }
        by.set(p, c);
      }
      return [...by].filter(([, c]) => c.value > 0).map(([p, c]) => ({ holder: p, teamId: c.teamId, season: c.season, gameId: null, value: c.value }));
    }
    return null;
  };
  for (const def of worldRecords.RECORDS_CONTENT.records) {
    const coach = def.scope === 'coach_career';
    const key = coach ? (comp ? worldRecords.bookKey(def.id, 'level', comp.level) : null) : (competitionId !== null ? worldRecords.bookKey(def.id, 'competition', competitionId) : null);
    // Season and coach-career lists come whole from the season lines (no cut, masterclaude "no caps");
    // game lists can only come from the run's books, which are all the run keeps of single games.
    const entries = fromLines(def.id) ?? (key ? state.books[key] ?? [] : []);
    const holderKind = coach ? 'person' as const : 'team' as const;
    const rows = rankRows(entries.map((e) => ({ holderId: e.holder, value: e.value, teamId: e.teamId, seasonYear: e.season, gameId: e.gameId, imported: false })), entries.length)
      .map((r) => ({ ...r, holderKind }));
    lists.push({
      categoryId: def.id, scope: def.scope === 'season' ? 'season' : coach ? 'career' : 'game', postseason: def.scope === 'postseason_game', minimum: null,
      holderKind, thisWorld: rows, allTime: rows, vacated: [],
    });
  }
  const out = { competitionId, teamId: null, postseason: false, lists };
  parts.records.set(k, out);
  return out;
}

export function draftLegends(w: loop.LiveWorld, q: DraftLegendsQuery, index?: SearchIndex): DraftLegendsData {
  const parts = partsOf(w);
  const { rows, types } = parts;
  const names: Record<string, string> = {};
  const lineText = parts.lineText;
  const named = (kind: string, id: number) => { const n = nameOf(w, kind, id); if (n) names[`${kind}:${id}`] = n; };
  let page: PageModel | null = null;
  if (q.link) {
    page = buildPage({ kind: q.link.kind, id: q.link.id }, visibleEvents(rows, [], () => undefined), {
      types, keepLine: awards.keepLine(), tier: 1, labels: w.hall.members.some((m) => m.personId === q.link!.id) && q.link.kind === 'person' ? ['hall_of_fame'] : [], legendsTypes: undefined,
    });
    for (const l of [q.link, ...pageLinks(page)]) named(l.kind, l.id);
  }
  const competitionId = competitionOf(w, q.link);

  // Chronicle: the newest season of the competition; a history-run season shows season-level entries.
  const newest = w.seasons.at(-1)?.seasonYear ?? null;
  const chronicle = competitionId !== null && newest !== null
    ? buildChronicle(rows, competitionId, newest, { threshold: awards.consumerThreshold('chronicle'), calendar: () => ({ section: 'offseason', week: 0 }), historyRun: true, lastTitleBefore: parts.lastTitle })
    : null;
  if (chronicle?.summary) named('team', Number(chronicle.summary.params['team']));

  const eras = erasOf(w, parts, competitionId);
  for (const b of eras?.blocks ?? []) for (const t of b.teams) named('team', t.teamId);

  const rootId = q.link?.kind === 'person' ? q.link.id : defaultRoot(w, competitionId);
  const tree = rootId === null ? null : flattenTree(coachingTree(rootId, treeStaff(w, parts, rootId)));
  if (tree) { named('person', tree.rootId); for (const n of tree.nodes) { named('person', n.personId); for (const c of n.laterChairs) named('team', c.teamId); } }

  const teamA = (q.link?.kind === 'team' ? w.teams.find((t) => t.id === q.link!.id && t.rivalTeamIds.length > 0) : undefined)
    ?? w.teams.find((t) => (competitionId === null || t.competitionId === competitionId) && t.rivalTeamIds.length > 0) ?? w.teams.find((t) => t.rivalTeamIds.length > 0);
  let rivalry: DraftLegendsData['rivalry'] = null;
  if (teamA) {
    const b = teamA.rivalTeamIds[0]!;
    // The run keeps season lines, not game rows; the page is built only when game rows exist.
    const games = seriesGames(rows, teamA.id, b);
    rivalry = { teamA: teamA.id, teamB: b, exists: true, page: games.length ? rivalryPage(rows, teamA.id, b) : null };
    named('team', teamA.id); named('team', b);
  }

  const records = recordsOfWorld(w, parts, competitionId);
  for (const l of records?.lists ?? []) for (const r of l.thisWorld) { named(r.holderKind, r.holderId); named('team', r.teamId); }

  let search: DraftLegendsData['search'] = null;
  if (q.search !== undefined) {
    const ix = index ?? draftSearchIndex(w);
    const found = ix.search(q.search, {}, w.date.seasonYear);
    search = { text: q.search, rows: found.map((r) => ({ kind: r.kind, id: r.id, first: r.first, last: r.last, birthYear: r.birthYear, role: r.role, lastTeamId: r.lastTeamId, match: r.match })) };
    for (const r of found) names[`${r.kind}:${r.id}`] = r.kind === 'person' ? `${r.first} ${r.last}` : r.last;
  }
  return { page, chronicle, eras, tree, rivalry, records, search, names, lineText };
}
