// The transfer portal in the off-screen loop (T6, X12.1.1). It runs inside the `moves` slot around the
// roster cycle: on a season's first pass the last cycle's market closes before the roster cycle (entrants
// still unsigned leave, PT-09), and after it the new cycle's entries are drawn (PT-02). Every pass then runs
// the market Wednesdays the world date has passed. Every college program takes part every week (MA-66).
//
// Who enters is league college's `entryChance` (T6.2.1) over the world's facts, and whether he may enter on
// a day is its `entryAllowed` (T6.1.1). Programs choose by observed grades only (K9). Nothing here is shown
// to anyone; the public part (entries) reaches screens through `portalInput` (read.ts).
import { stream } from '@gm/engine-core';
import { college } from '@gm/league';
import type { PersonRecord } from '@gm/schema';
import { isActive } from '../loop/lifecycle.ts';
import type { LiveWorld, StepContext, StepDigest, StepHandler } from '../loop/types.ts';
import { groupOf } from '../recruiting/binding.ts';
import { dayOfWorld, wednesdayOnOrAfter } from '../recruiting/calendar.ts';
import { gradeContext, gradeShare, levelOfTeam, rosteredSet, specOf, type GradeContext, type GradeShare, type Level, type RawLooks } from '../turnover/binding.ts';
import { PLAYER_SIGNED } from '../turnover/events.ts';
import { RULE_KEY } from '../turnover/params.ts';
import {
  cycleDates, finalDay, portalLevel, portalOf, STREAM_PORTAL, transferRules,
  type EntryVia, type PortalBinding, type PortalCycle, type PortalEntry, type WorldPortal,
} from './binding.ts';
import { TRANSFER_ENTERED, TRANSFER_UNPLACED } from './events.ts';
import { param } from './params.ts';

// League college's T6 functions, named bare (the level-word lint reads `college.` in a condition as a level branch).
const { entryChance, entryAllowed, postseasonWindow, coachChangeWindow } = college;

const HEAD = 'pos:head_coach';
const pid = (id: number) => ({ kind: 'person' as const, id });

interface Pass {
  readonly ctx: StepContext;
  readonly world: LiveWorld;
  readonly b: PortalBinding;
  readonly level: Level;
  readonly s: WorldPortal;
  readonly rules: college.TransferRules;
  readonly counts: Record<string, number>;
  grades: GradeContext | null;
  /** Rooms sorted by `grades` (team:group to ids), valid while `grades` is: cleared with it on every roster change. */
  rooms: Map<string, number[]>;
  /** The same rooms' grades by `grades`, best first (team:group), for counting who is ahead. */
  roomGrades: Map<string, Float64Array>;
  /** Person id to recruiting room (position group); positions do not change inside a pass. */
  readonly groups: Map<number, string | null>;
  /** Team id to prestige (fixed inside a pass). */
  prestige: Map<number, number> | null;
  /** Looks shared by this pass's grade contexts (only rosters move inside a pass); raw looks carry over from earlier passes. */
  readonly share: GradeShare;
}

function bump(p: Pass, k: string, by = 1): void { p.counts[k] = (p.counts[k] ?? 0) + by; }

/** College teams of the portal level this season, in id order. */
function collegeTeams(p: Pass): number[] {
  return p.world.teams.filter((t) => isActive(p.world, t.id) && levelOfTeam(p.world, t.id) === p.level).map((t) => t.id).sort((x, y) => x - y);
}

function headCoachOf(world: LiveWorld, teamId: number): number | null {
  for (const j of world.jobs.values()) if (j.teamId === teamId && j.positionId === HEAD && j.holderPersonId !== null) return j.holderPersonId;
  return null;
}

/** Eligibility left for the cycle's season (T5.2.1), as RC-07 counts it. */
function eligibleFor(p: Pass, person: PersonRecord, year: number): boolean {
  const e = person.playing?.eligibility.college;
  if (!e) return false;
  if (param('entry.skipNewlyEnrolled') !== 0 && e.clockStartYear === year) return false;
  const seasons = p.b.turnover.rule(p.level, RULE_KEY.seasonsOfCompetition);
  const clock = p.b.turnover.rule(p.level, RULE_KEY.clockYears);
  const start = e.clockStartYear ?? year;
  return (seasons === undefined || e.seasonsOfCompetitionUsed < seasons) && (clock === undefined || year - start < clock);
}

/** Recruiting room of a player, or null (no position or no room). */
function groupOfPerson(p: Pass, id: number): string | null {
  let g = p.groups.get(id);
  if (g === undefined) {
    const pos = p.world.people.get(id)?.playing?.position;
    g = pos === undefined ? null : groupOf(pos);
    p.groups.set(id, g);
  }
  return g;
}

/** Drop the grade context and everything sorted by it (the rosters or the seen set changed). */
function invalidate(p: Pass): void { p.grades = null; p.rooms.clear(); p.roomGrades.clear(); }

function grades(p: Pass): GradeContext {
  if (p.grades) return p.grades;
  p.rooms.clear();
  p.roomGrades.clear();
  // Entrants are graded as players with college film (T6.3.1: narrower than a high school look), so they
  // count as rostered for the look even after they leave their roster.
  const seen = rosteredSet(p.world);
  for (const e of p.s.cycle?.entries ?? []) if (e.status !== 'pending') seen.add(e.personId);
  p.grades = gradeContext(p.world, seen, {}, p.share);
  return p.grades;
}

/** Players of a team in one recruiting room, roster order (no grades needed). */
function members(p: Pass, teamId: number, group: string): number[] {
  return (p.world.rosters.get(teamId) ?? []).filter((id) => groupOfPerson(p, id) === group);
}

/**
 * Players of a team in one recruiting room, best observed grade first (the team's own depth order). Kept
 * until the next roster change; callers must not change the array.
 */
function room(p: Pass, teamId: number, group: string): readonly number[] {
  const g = grades(p);
  const k = `${teamId}:${group}`;
  let r = p.rooms.get(k);
  if (r === undefined) {
    r = members(p, teamId, group).sort((a, b) => g.grade(teamId, b) - g.grade(teamId, a) || a - b);
    p.rooms.set(k, r);
  }
  return r;
}

/** How many players of the team's room it grades strictly above `grade`, by binary search over the room's sorted grades. */
function aheadInRoom(p: Pass, teamId: number, group: string, grade: number): number {
  const k = `${teamId}:${group}`;
  let gs = p.roomGrades.get(k);
  if (gs === undefined) {
    const g = grades(p);
    const r = room(p, teamId, group);
    gs = Float64Array.from(r, (id) => g.grade(teamId, id));
    p.roomGrades.set(k, gs);
  }
  // gs is non-increasing: find the first index whose grade is not above `grade`.
  let lo = 0, hi = gs.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (gs[mid]! > grade) lo = mid + 1; else hi = mid; }
  return lo;
}

/** How many of `ids` the team grades strictly above `grade`. */
function countAbove(g: GradeContext, teamId: number, ids: readonly number[], grade: number): number {
  let n = 0;
  for (const id of ids) if (g.grade(teamId, id) > grade) n++;
  return n;
}

function starters(group: string): number { return param(`starters.${group}`); }

function winShare(world: LiveWorld, teamId: number, season: number): number | null {
  const last = world.seasons.at(-1);
  if (!last || last.seasonYear !== season) return null;
  const r = last.records[teamId];
  const n = r ? r.wins + r.losses + r.ties : 0;
  return n === 0 ? null : (r!.wins + r!.ties / 2) / n;
}

/** T6.2.1 factors for one player from what the world holds; stand-ins are PT-04. */
function factors(p: Pass, teamId: number, id: number, coachLeft: boolean, year: number): college.RetentionFactors {
  const group = groupOfPerson(p, id);
  const blocked = group !== null && room(p, teamId, group).indexOf(id) >= starters(group);
  const share = winShare(p.world, teamId, year - 1);
  return {
    satisfaction: param('stand.satisfaction'),
    blockedOnDepthChart: blocked,
    // PT-06: a head coaching change stands for the position coach's departure (position coaches are not tied to rooms off-screen).
    positionCoachLeft: coachLeft,
    payToMarket: param('stand.payToMarket'),
    teamLosing: share !== null && share < param('losing.winShareBelow'),
    backupWithEligibility: blocked,
    relationship: param('stand.relationship'),
    rolePromise: false,
  };
}

function entryContext(p: Pass, teamId: number, id: number, hiredDay: number | null, lastGameDay: number | null): college.EntryContext {
  return { teamLastGameDay: lastGameDay, headCoachHiredDay: hiredDay, priorTransfers: p.s.transfers[id] ?? 0, hasEligibilityLeft: true, graduated: false };
}

function dayIn(w: { open: number; close: number }, rng: { int(lo: number, hi: number): number }): number {
  return w.open + rng.int(0, w.close - w.open);
}

function addEntry(p: Pass, c: PortalCycle, e: Omit<PortalEntry, 'status' | 'toTeamId' | 'signedDay'>): void {
  c.entries.push({ ...e, status: 'pending', toTeamId: null, signedDay: null });
  bump(p, `portal_drawn_${e.via}`);
}

/** PT-02: the cycle's entries, drawn once when it opens, each on a day his window allows. */
function openCycle(p: Pass, year: number, today: number, changed: ReadonlySet<number>): void {
  const d = cycleDates(p.b, year);
  if (!d || today > d.window.close) return;
  const c: PortalCycle = { year, window: d.window, windowStatus: d.windowStatus, marketClose: d.marketClose, coachDraws: [...changed].sort((x, y) => x - y), entries: [], throughDay: null };
  p.s.cycle = c;
  const title = new Set(p.s.titleTeams[year - 1] ?? []);
  const last = title.size > 0 ? finalDay(p.b, year - 1) : null;
  for (const teamId of collegeTeams(p)) {
    const coachLeft = changed.has(teamId);
    const lastGame = title.has(teamId) ? last : null;
    const post = lastGame !== null ? postseasonWindow(d.window, lastGame, p.rules) : null;
    for (const id of [...(p.world.rosters.get(teamId) ?? [])].sort((x, y) => x - y)) {
      const person = p.world.people.get(id);
      if (!person?.playing || p.world.status.get(id) !== 'active' || !eligibleFor(p, person, year)) continue;
      const rng = stream(p.world.seed, STREAM_PORTAL, [year, id, 'entry']);
      if (!rng.chance(entryChance(factors(p, teamId, id, coachLeft, year)))) continue;
      const via: EntryVia = post ? 'postseason' : 'window';
      const day = dayIn(post ?? d.window, rng);
      const v = entryAllowed(day, d.window, entryContext(p, teamId, id, coachLeft ? today : null, lastGame), p.rules);
      if (!v.ok) { bump(p, `portal_refused_${v.reason}`); continue; }
      addEntry(p, c, { personId: id, position: person.playing.position, fromTeamId: teamId, enteredDay: day, via: v.via === 'coach_change' ? 'coach_change' : via });
    }
  }
}

/**
 * PT-06: a head coaching change after the cycle opened gives that team's players the coaching-change window.
 * The draw adds only the extra chance the change brings, so a player is never drawn twice at full odds.
 */
function coachChangeDraw(p: Pass, c: PortalCycle, teamId: number, hiredDay: number): void {
  c.coachDraws.push(teamId);
  c.coachDraws.sort((x, y) => x - y);
  const w = coachChangeWindow(hiredDay, p.rules);
  if (!w || w.close > c.marketClose) return;
  const entered = new Set(c.entries.map((e) => e.personId));
  for (const id of [...(p.world.rosters.get(teamId) ?? [])].sort((x, y) => x - y)) {
    const person = p.world.people.get(id);
    if (entered.has(id) || !person?.playing || p.world.status.get(id) !== 'active' || !eligibleFor(p, person, c.year)) continue;
    const p0 = entryChance(factors(p, teamId, id, false, c.year));
    const p1 = entryChance(factors(p, teamId, id, true, c.year));
    const extra = p0 >= 1 ? 0 : Math.max(0, (p1 - p0) / (1 - p0));
    const rng = stream(p.world.seed, STREAM_PORTAL, [c.year, id, 'coach', hiredDay]);
    if (!rng.chance(extra)) continue;
    const day = dayIn(w, rng);
    const v = entryAllowed(day, c.window, entryContext(p, teamId, id, hiredDay, null), p.rules);
    if (!v.ok) { bump(p, `portal_refused_${v.reason}`); continue; }
    addEntry(p, c, { personId: id, position: person.playing.position, fromTeamId: teamId, enteredDay: day, via: 'coach_change' });
  }
}

/** Entries whose day has come are announced and leave their roster (their place opens, T6.2.1 outputs). */
function announce(p: Pass, c: PortalCycle, upTo: number): void {
  for (const e of c.entries) {
    if (e.status !== 'pending' || e.enteredDay > upTo) continue;
    e.status = 'in_market';
    p.world.rosters.set(e.fromTeamId, (p.world.rosters.get(e.fromTeamId) ?? []).filter((x) => x !== e.personId));
    invalidate(p);
    p.ctx.emit({ type: TRANSFER_ENTERED, date: p.world.date, subjects: [pid(e.personId)], payload: { team: e.fromTeamId, via: e.via, day: e.enteredDay }, witnesses: { kind: 'public' }, tier: p.ctx.tierOfTeam(e.fromTeamId) });
    bump(p, 'portal_entered');
  }
}

function prestigeOf(p: Pass, teamId: number): number {
  if (!p.prestige) p.prestige = new Map(p.world.teams.map((t) => [t.id, t.prestige ?? 0]));
  return p.prestige.get(teamId) ?? 0;
}

/**
 * PT-07, PT-08: one market Wednesday. Programs with roster room, best prestige first ("programs with money
 * buy starters", T6.3.1), offer to entrants who would start for them by their own observed grade. Each entrant, best public grade first, signs the offer he likes
 * most among programs that still have room.
 */
function marketDay(p: Pass, c: PortalCycle, day: number): void {
  const market = c.entries.filter((e) => e.status === 'in_market').sort((a, b) => a.personId - b.personId);
  if (market.length === 0) return;
  const g = grades(p);
  const teams = collegeTeams(p).sort((a, b) => prestigeOf(p, b) - prestigeOf(p, a) || a - b);
  const roomLeft = new Map<number, number>();
  for (const t of teams) roomLeft.set(t, specOf(p.b.turnover, p.world, t).rosterLimit - (p.world.rosters.get(t)?.length ?? 0));
  const offers = new Map<number, number[]>();
  const depthToSign = param('market.depthToSign');
  const grade$ = marketGrades(p, g, market);
  for (const t of teams) {
    const r = roomLeft.get(t)!;
    if (r <= 0) continue;
    const wanted: { id: number; grade: number }[] = [];
    for (let i = 0; i < market.length; i++) {
      const e = market[i]!;
      if (e.fromTeamId === t) continue;
      const group = groupOf(e.position);
      if (group === null) continue;
      // PT-07: a program takes an entrant who would start in his room by its own grade (`market.depthToSign`
      // times starters); the rest of its room it leaves to the next class and walk-ons (T6.3.1).
      const grade = grade$(t, i);
      const ahead = aheadInRoom(p, t, group, grade);
      if (ahead < depthToSign * starters(group)) wanted.push({ id: e.personId, grade });
    }
    wanted.sort((a, b) => b.grade - a.grade || a.id - b.id);
    for (const w of wanted.slice(0, Math.min(r, param('market.offersPerWeek')))) { const a = offers.get(w.id); if (a) a.push(t); else offers.set(w.id, [t]); }
  }
  const order = market.filter((e) => offers.has(e.personId)).sort((a, b) => g.publicGrade(b.personId) - g.publicGrade(a.personId) || a.personId - b.personId);
  for (const e of order) {
    const rng = stream(p.world.seed, STREAM_PORTAL, [c.year, e.personId, 'choose', day]);
    let best: number | null = null, bestScore = -Infinity;
    for (const t of offers.get(e.personId)!) {
      const noise = param('choice.noise') * rng.normal();
      if ((roomLeft.get(t) ?? 0) <= 0) continue;
      const group = groupOf(e.position);
      // Only who is in the room counts here (its order is not used), so the room is read as it stands after this day's signings.
      const startsThere = group !== null && countAbove(g, t, members(p, t, group), g.grade(t, e.personId)) < starters(group);
      const score = param('choice.prestigeWeight') * prestigeOf(p, t) + param('choice.roleWeight') * (startsThere ? 1 : 0) + noise;
      if (score > bestScore) { best = t; bestScore = score; }
    }
    if (best === null) continue;
    sign(p, e, best, day);
    roomLeft.set(best, (roomLeft.get(best) ?? 0) - 1);
  }
}

/**
 * Every program's grade of every market entrant, as `g.grade` gives it, without a fresh look per pair each market
 * day: a club's look at an entrant (its value and its weight against the prior, `filmPart`) reads only his playing
 * block, the club's lean and the season, so it is kept for the season while the block stands; only the census
 * prior mean is read from today's context. The grade is worked as the context works it, m0 + w * (value - m0),
 * so it is the same number. A standard world's market looked at about a million pairs a day (profile 2026-11-30).
 */
function marketGrades(p: Pass, g: GradeContext, market: readonly PortalEntry[]): (teamId: number, index: number) => number {
  if (!g.filmPart || !g.priorMean) return (t, i) => g.grade(t, market[i]!.personId);
  const kept = marketLooksOf(p.world);
  const rows = market.map((e) => {
    const playing = p.world.people.get(e.personId)?.playing ?? null;
    let row = kept.get(e.personId);
    if (row === undefined || row.playing !== playing) { row = { playing, parts: new Map() }; kept.set(e.personId, row); }
    return row;
  });
  // Today's prior mean for an entrant, by the level of the club looking (the census is per level).
  const levelOf = new Map<number, Level>();
  const m0s = market.map(() => new Map<Level, number>());
  return (t, i) => {
    const row = rows[i]!;
    if (row.playing === null) return g.grade(t, market[i]!.personId);
    let part = row.parts.get(t);
    if (part === undefined) {
      const f = g.filmPart!(t, market[i]!.personId);
      if (f === null) return g.grade(t, market[i]!.personId);
      part = f;
      row.parts.set(t, part);
    }
    let level = levelOf.get(t);
    if (level === undefined) { level = levelOfTeam(p.world, t); levelOf.set(t, level); }
    let m0 = m0s[i]!.get(level);
    if (m0 === undefined) { m0 = g.priorMean!(t, market[i]!.personId); m0s[i]!.set(level, m0); }
    return m0 + part.w * (part.value - m0);
  };
}

/** Market looks kept for one season, per world, by entrant (dropped when the season turns, like RAW_LOOKS). */
const MARKET_LOOKS = new WeakMap<LiveWorld, { season: number; byPerson: Map<number, { playing: object | null; parts: Map<number, { value: number; w: number }> }> }>();

function marketLooksOf(world: LiveWorld): Map<number, { playing: object | null; parts: Map<number, { value: number; w: number }> }> {
  const season = world.date.seasonYear;
  let s = MARKET_LOOKS.get(world);
  if (!s || s.season !== season) { s = { season, byPerson: new Map() }; MARKET_LOOKS.set(world, s); }
  return s.byPerson;
}

function sign(p: Pass, e: PortalEntry, teamId: number, day: number): void {
  p.world.rosters.set(teamId, [...(p.world.rosters.get(teamId) ?? []), e.personId]);
  e.status = 'signed'; e.toTeamId = teamId; e.signedDay = day;
  p.s.transfers[e.personId] = (p.s.transfers[e.personId] ?? 0) + 1;
  invalidate(p);
  p.ctx.emit({ type: PLAYER_SIGNED, date: p.world.date, subjects: [pid(e.personId)], payload: { kind: 'transfer', team: teamId }, witnesses: { kind: 'public' }, tier: p.ctx.tierOfTeam(teamId) });
  bump(p, 'portal_signed');
}

/** Market Wednesdays after the last one run, up to `upTo` and never past the market close; entries are announced on their own days. */
function runMarket(p: Pass, c: PortalCycle, upTo: number): void {
  const last = Math.min(upTo, c.marketClose);
  let d = wednesdayOnOrAfter(Math.max(c.window.open, (c.throughDay ?? c.window.open - 1) + 1));
  for (; d <= last; d += 7) {
    announce(p, c, d);
    marketDay(p, c, d);
    c.throughDay = d;
  }
  announce(p, c, last);
}

/** PT-09: the market closes the day before the season's first week; entrants still unsigned leave football. */
function closeCycle(p: Pass, c: PortalCycle): void {
  runMarket(p, c, c.marketClose);
  const byVia: Record<EntryVia, number> = { window: 0, postseason: 0, coach_change: 0 };
  let signed = 0, unplaced = 0;
  for (const e of c.entries) {
    byVia[e.via]++;
    if (e.status === 'in_market') {
      e.status = 'unplaced';
      p.ctx.markOutOfFootball(e.personId);
      p.ctx.emit({ type: TRANSFER_UNPLACED, date: p.world.date, subjects: [pid(e.personId)], payload: { team: e.fromTeamId, day: c.marketClose }, witnesses: { kind: 'none' }, tier: 3 });
      bump(p, 'portal_unplaced');
    }
    if (e.status === 'signed') signed++;
    if (e.status === 'unplaced') unplaced++;
  }
  p.s.history.push({ year: c.year, programs: collegeTeams(p).length, entered: c.entries.filter((e) => e.status !== 'pending').length, signed, unplaced, byVia });
  p.s.cycle = null;
}

/**
 * Raw looks kept between passes of one season, per world (not world state: each look carries its inputs and
 * is redrawn when one differs, so a cold store after a load gives the same grades). Dropped when the season
 * turns, so it holds one season's looks at most.
 */
const RAW_LOOKS = new WeakMap<LiveWorld, { season: number; raw: RawLooks }>();

function rawLooksOf(world: LiveWorld): RawLooks {
  const season = world.date.seasonYear;
  let s = RAW_LOOKS.get(world);
  if (!s || s.season !== season) { s = { season, raw: new Map() }; RAW_LOOKS.set(world, s); }
  return s.raw;
}

function passOf(ctx: StepContext, b: PortalBinding): Pass | null {
  const level = portalLevel(b);
  if (level === null) return null;
  return { ctx, world: ctx.world, b, level, s: portalOf(ctx.world), rules: transferRules(b, level), counts: {}, grades: null, rooms: new Map(), roomGrades: new Map(), groups: new Map(), prestige: null, share: gradeShare(rawLooksOf(ctx.world)) };
}

/** Before the roster cycle: close a cycle from an earlier season (its market has run out by the new season). */
export function closePortal(ctx: StepContext, b: PortalBinding): StepDigest {
  const p = passOf(ctx, b);
  if (!p) return {};
  const c = p.s.cycle;
  if (c && c.year < ctx.world.date.seasonYear) closeCycle(p, c);
  return p.counts;
}

/** After the roster cycle: note title teams and coaching changes, open this season's cycle, and run the market to the world date. */
export function runPortal(ctx: StepContext, b: PortalBinding): StepDigest {
  const p = passOf(ctx, b);
  if (!p) return { portal: false };
  const { world, s } = p;
  const season = world.date.seasonYear;
  const today = dayOfWorld(world.date);
  const teams = collegeTeams(p);
  const inTeams = new Set(teams);
  const title = new Set(s.titleTeams[season] ?? []);
  for (const r of world.results) if (r.title) for (const t of [r.homeTeamId, r.awayTeamId]) if (inTeams.has(t)) title.add(t);
  if (title.size > 0) s.titleTeams[season] = [...title].sort((x, y) => x - y);
  for (const y of Object.keys(s.titleTeams).map(Number)) if (y < season - 1) delete s.titleTeams[y];
  // Coaching changes since the last pass (a team seen for the first time is not a change).
  const changed = new Set<number>();
  for (const t of teams) {
    const now = headCoachOf(world, t);
    if (t in s.headCoaches && now !== null && s.headCoaches[t] !== now) changed.add(t);
    s.headCoaches[t] = now;
  }
  if (s.cycle && s.cycle.year < season) closeCycle(p, s.cycle);
  if (!s.cycle) openCycle(p, season, today, changed);
  else for (const t of [...changed].sort((x, y) => x - y)) if (!s.cycle.coachDraws.includes(t)) coachChangeDraw(p, s.cycle, t, today);
  if (s.cycle) runMarket(p, s.cycle, today);
  const c = s.cycle;
  return { ...p.counts, portal_cycle: c?.year ?? null, portal_entries: c?.entries.length ?? 0, portal_in_market: c?.entries.filter((e) => e.status === 'in_market').length ?? 0 };
}

/** The `moves` slot with the portal: the last cycle closes first, then the roster cycle (`inner`), then this season's portal. */
export function movesWithPortal(b: PortalBinding, inner: StepHandler): StepHandler {
  return (ctx) => {
    const d0 = closePortal(ctx, b);
    const d1 = inner(ctx) ?? {};
    const d2 = runPortal(ctx, b);
    return { ...d1, ...d0, ...d2 };
  };
}
