// The staff work week in the career (S3.1.1, gap audit 2026-11-29 item 1). Every staff in the seat's competition
// does its week's duties (film breakdown, scout cards, tendency and self-scout reports, cut-ups, drawings, snap
// grades, ...) against the season's real film, and each product is graded: truth parts against what the film
// holds, boss parts by the seat's own boss (coach-ai boss `judgeFor`). The user's seat, when it is a seat with
// duties, gets the same week as a task list with due slots; he hands work in through the desk and it is graded
// with everyone's at the end of the week. Work not handed in counts as not done (S3.3.1 rule 5).
//
// Life cycle: at each weekly pass the desk closes the week it opened at the pass before (grades it) and opens the
// coming one. The open week keeps only what rebuilds it (teams, opponents, the last week of film it may read), so
// the film tasks are rebuilt from the archive and never saved twice. All state lives in the world's system state
// under `career.staffWork` (plain data, folded into the world hash, saved with the world).
//
// Decisions (SW-1 to SW-6; DECISIONS.md):
//   SW-1 only the seat's competition runs the week: its games are the ones with film. Other competitions' staffs
//        do not yet (no film archive for them).
//   SW-2 a boss's S4.1.1 facets sit at the middle (50) and he holds no beliefs until people carry X1 facets (as
//        coach-state CS-3); his K2 profile is generated from the world seed and his person id.
//   SW-3 the ladder's S3.1.1 events are not written to the world log (their types are not in the world registry);
//        the desk keeps the record per person and family instead (CR to the schema integrator).
//   SW-4 an AI staff member's accuracy comes from his hidden K2 evaluation z (ladder ai.* params, Assumption).
//   SW-5 snap-by-snap assignment truth is not on film yet; snap counts come from film, marks from the seed.
//   SW-6 practice duties (charts, signals, video, scout period) have no practice record to grade against yet and
//        use the ladder's seeded stand-in truth.
//   SW-7 his duty hours are charged into his planned week up to their due days; the boss's required hours are the floor.
//   SW-8 his breakdown tags reach the opponent study as entered (S3.3.1 rule 4), field by field; blanks keep the
//        staff's tags (rule 5).
import { stream } from '@gm/engine-core';
import { ladder, positions } from '@gm/career';
import { boss as bossAi, profile as coachProfile, type preparation } from '@gm/coach-ai';
import type { loop } from '@gm/world';
import type { FilmArchive } from '../week-loop/film.ts';
import { staffOf } from './team-delegation.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key of the staff work week. */
export const STAFF_WORK_KEY = 'career.staffWork';
const STREAM = 'career.staffWork';
const MIDDLE_FACET = 50;
/** How many of the user's weeks the record keeps (the work screens show the season). */
const USER_WEEKS_KEPT = 40;

/** One team's open week: the opponent it prepares for and the film it may read. */
export interface OpenTeamWeek {
  readonly worldTeamId: number;
  readonly seasonTeamId: number;
  readonly opponentSeasonId: number | null;
  readonly kind: ladder.WeekKind;
}

export interface OpenWeek {
  readonly season: number;
  readonly worldWeek: number;
  /** Film of games before this season-session week only (the week the opponent is played in). */
  readonly filmBeforeWeek: number;
  readonly teams: readonly OpenTeamWeek[];
}

/** Running grade of one person in one duty family (S8.1.1 demonstrated record; no hidden value is raised). */
export interface FamilyRecord { readonly n: number; readonly sum: number; readonly hours: number }

export interface UserProduct {
  readonly dutyId: string;
  readonly grade: number | null;
  readonly truthScore: number | null;
  readonly bossScore: number | null;
  readonly pending: 'boss' | 'outcome' | null;
  readonly hours: number;
  readonly late: boolean;
  readonly used: boolean | 'boss_decides';
}

export interface UserWeek { readonly season: number; readonly worldWeek: number; readonly seatId: number; readonly products: readonly UserProduct[]; readonly hours: number }

export interface StaffWorkState {
  readonly version: 1;
  readonly open: OpenWeek | null;
  /** The user's hand-ins for the open week, by duty id. */
  readonly handedIn: Readonly<Record<string, ladder.Submission>>;
  /** person id -> duty family -> record. */
  readonly record: Readonly<Record<string, Readonly<Record<string, FamilyRecord>>>>;
  readonly userWeeks: readonly UserWeek[];
  /**
   * The user's tasks for the open week as the coach's week reads them (E7: duty hours charged into his planned week),
   * written when the week opens; absent when he holds no seat with duties.
   */
  readonly plan?: UserPlan;
}

/** One task of the user's open week, as his time week charges it. */
export interface UserPlanTask { readonly dutyId: string; readonly kind: string; readonly day: ladder.WeekDay | null; readonly hours: number }
export interface UserPlan { readonly seatId: number; readonly teamId: number; readonly tasks: readonly UserPlanTask[] }

const EMPTY: StaffWorkState = { version: 1, open: null, handedIn: {}, record: {}, userWeeks: [] };

export function staffWorkState(w: LiveWorld): StaffWorkState {
  return (w.systemState.get(STAFF_WORK_KEY) as StaffWorkState | undefined) ?? EMPTY;
}

/** What the desk reads of the season session (structural, so tests can hand in a small season). */
export interface SeasonFilm {
  readonly film: FilmArchive;
  readonly season: number;
  /** The coming season-session week. */
  readonly week: number;
  readonly over: boolean;
  /** The season-session teams and their coming fixtures. */
  readonly teams: readonly number[];
  readonly fixtures: readonly { readonly week: number; readonly home: number; readonly away: number }[];
}

export interface StaffWeekContext {
  readonly world: LiveWorld;
  readonly season: SeasonFilm;
  readonly level: 'pro' | 'college';
  worldTeamOf(seasonTeamId: number): number | null;
}

/** The coming opponent and week of a season team: its first fixture at or after the coming week. */
function nextFixture(s: SeasonFilm, teamId: number): { week: number; opponent: number } | null {
  let best: { week: number; opponent: number } | null = null;
  for (const f of s.fixtures) {
    if (f.week < s.week || (f.home !== teamId && f.away !== teamId)) continue;
    if (!best || f.week < best.week) best = { week: f.week, opponent: f.home === teamId ? f.away : f.home };
  }
  return best;
}

/** The week to open for every team of the season (a team with no game in the coming week has a bye). */
export function openWeek(ctx: StaffWeekContext): OpenWeek | null {
  const s = ctx.season;
  if (s.over) return null;
  const teams: OpenTeamWeek[] = [];
  for (const id of [...s.teams].sort((a, b) => a - b)) {
    const w = ctx.worldTeamOf(id);
    if (w === null) continue;
    const next = nextFixture(s, id);
    const game = next !== null && next.week === s.week;
    teams.push({ worldTeamId: w, seasonTeamId: id, opponentSeasonId: game ? next!.opponent : null, kind: game ? 'game' : 'bye' });
  }
  return { season: s.season, worldWeek: ctx.world.week, filmBeforeWeek: s.week, teams };
}

const asFilm = (rows: readonly ladder.FilmPlay[]): ladder.FilmPlay[] => [...rows];

/** The film a team's staff reads this week, cut to games before the open week. */
export function filmWeek(film: FilmArchive, season: number, beforeWeek: number, teamId: number, opponentId: number | null): ladder.FilmWeek {
  const games = (team: number) => film.gamesOf(team, season).filter((g) => g.week < beforeWeek).map((g) => g.gameId);
  const all = new Map<number, readonly ladder.FilmPlay[]>();
  const rowsOf = (team: number, ids: readonly number[]) => {
    if (ids.length === 0) return [];
    let rows = all.get(team);
    if (!rows) { rows = asFilm(film.teamRows(team, { season })); all.set(team, rows); }
    const set = new Set(ids);
    return rows.filter((r) => set.has(r.gameId));
  };
  const own = games(teamId);
  const opp = opponentId === null ? [] : games(opponentId);
  const breakdown = ladder.param('film.breakdownGames'), selfScout = ladder.param('film.selfScoutGames');
  return {
    opponentRecent: opponentId === null ? [] : rowsOf(opponentId, opp.slice(-breakdown)),
    opponentAll: opponentId === null ? [] : rowsOf(opponentId, opp),
    ownRecent: rowsOf(teamId, own.slice(-selfScout)),
    ownLast: rowsOf(teamId, own.slice(-1)),
  };
}

const ROLE_BY_RUNG = (rung: number | null): coachProfile.CoachRole => (rung !== null && rung >= 8 ? 'headCoach' : 'positionCoach');
const roleOf = (seat: positions.Seat): coachProfile.CoachRole => {
  if (seat.rung === 7) return seat.side === 'defense' ? 'defensiveCoordinator' : seat.side === 'special_teams' ? 'specialTeamsCoordinator' : 'offensiveCoordinator';
  return ROLE_BY_RUNG(seat.rung);
};

/** A staff member's K2 profile from the world seed and his person id (hidden parameters, E9.5.2; as the game-calling staff do). */
function profileOf(w: LiveWorld, level: 'pro' | 'college', personId: number, seat: positions.Seat): coachProfile.CoachProfile {
  return coachProfile.generateCoachProfile(
    { personId: `p${personId}`, level, role: roleOf(seat), age: 45, playedSide: null, seasonsCalling: seat.rung === 7 ? 3 : 0, seasonsAsHeadCoach: seat.rung !== null && seat.rung >= 8 ? 3 : 0 },
    stream(w.seed, 'coachAI', ['staff_work_profile', personId]),
  );
}

/** The held seat a seat reports to, walking up past empty seats (S4: the boss is whoever holds the seat above). */
function bossSeat(staff: positions.Staff, seat: positions.Seat): positions.Seat | null {
  const byId = new Map(staff.seats.map((s) => [s.seatId, s] as const));
  let up = seat.reportsToSeatId === null ? undefined : byId.get(seat.reportsToSeatId);
  for (let i = 0; up && i < staff.seats.length; i++) {
    if (up.holderPersonId !== null && up.holderPersonId !== seat.holderPersonId) return up;
    up = up.reportsToSeatId === null ? undefined : byId.get(up.reportsToSeatId);
  }
  return null;
}

/** The seat's boss as a ladder judge (SW-2), or null for a seat with no one above it. */
function judgeOf(w: LiveWorld, level: 'pro' | 'college', staff: positions.Staff, seat: positions.Seat, open: OpenWeek): ladder.BossJudge | null {
  const up = bossSeat(staff, seat);
  if (!up || up.holderPersonId === null) return null;
  const b: bossAi.Boss = {
    personId: up.holderPersonId, profile: profileOf(w, level, up.holderPersonId, up), beliefs: {}, imported: false,
    facets: { standards: MIDDLE_FACET, delegation: MIDDLE_FACET, ego: MIDDLE_FACET, loyaltyToStaff: MIDDLE_FACET, hoursCulture: MIDDLE_FACET, detailFocus: {} },
  };
  const draws = stream(w.seed, 'career', [STREAM, 'boss', open.season, open.worldWeek, seat.seatId]);
  return bossAi.judgeFor(b, draws);
}

const sideOf = (seat: positions.Seat): ladder.FilmSide | null => (seat.side === 'offense' ? 'offense' : seat.side === 'defense' ? 'defense' : null);

/** The user's seat on a staff, if he holds one there. */
function userSeat(w: LiveWorld, staff: positions.Staff): positions.Seat | null {
  return w.userPersonId === null ? null : staff.seats.find((s) => s.holderPersonId === w.userPersonId) ?? null;
}

/** Film weeks already cut this pass, by team and opponent (unpacking the archive is the costly part). */
type FilmCache = Map<string, ladder.FilmWeek>;

/** The truth source of one seat in one team's open week. */
function truthFor(ctx: StaffWeekContext, open: OpenWeek, t: OpenTeamWeek, seat: positions.Seat, cache: FilmCache = new Map()): ladder.TruthSource {
  const s = ctx.world.seed;
  const key = `${t.seasonTeamId}:${t.opponentSeasonId ?? 'none'}`;
  let fw = cache.get(key);
  if (!fw) { fw = filmWeek(ctx.season.film, open.season, open.filmBeforeWeek, t.seasonTeamId, t.opponentSeasonId); cache.set(key, fw); }
  const fallback = ladder.syntheticTruth(stream(s, 'career', [STREAM, 'stand_in', open.season, open.worldWeek, t.worldTeamId, seat.seatId]));
  const snaps = stream(s, 'career', [STREAM, 'snaps', open.season, open.worldWeek, t.worldTeamId, seat.seatId]);
  const snapTruth = (n: number) => Array.from({ length: n }, () => ({ assignment: snaps.chance(0.9), technique: ([-1, 0, 1] as const)[snaps.int(0, 2)]! }));
  return ladder.filmTruth(fw, sideOf(seat), fallback, snapTruth);
}

function addRecord(rec: Record<string, Record<string, FamilyRecord>>, personId: number, family: string, grade: number | null, hours: number): void {
  const p = (rec[String(personId)] ??= {});
  const r = p[family] ?? { n: 0, sum: 0, hours: 0 };
  p[family] = grade === null ? { ...r, hours: r.hours + hours } : { n: r.n + 1, sum: r.sum + Math.round(grade * 10) / 10, hours: r.hours + hours };
}

const DUTY_FAMILY = new Map(ladder.DUTIES.duties.map((d) => [d.id, d.family] as const));

/** The user's task list for the open week: his seat's week-screen duties with due slots and hours, or null. */
export function userTasks(ctx: StaffWeekContext): { readonly seatId: number; readonly teamId: number; readonly tasks: readonly ladder.WorkTask[] } | null {
  const st = staffWorkState(ctx.world);
  const open = st.open;
  if (!open) return null;
  for (const t of open.teams) {
    const staff = staffOf(ctx.world, t.worldTeamId, ctx.level);
    const seat = staff ? userSeat(ctx.world, staff) : null;
    if (!staff || !seat) continue;
    const list = ladder.weekScreen(ladder.seatDutyList(staff, seat.seatId), t.kind);
    return { seatId: seat.seatId, teamId: t.worldTeamId, tasks: list.map(ladder.workTask) };
  }
  return null;
}

/** The task's work rebuilt from the film, for the user's form; null when the duty is not his this week. */
function userTask(ctx: StaffWeekContext, dutyId: string): { task: ladder.DutyTask; seat: positions.Seat } | null {
  const open = staffWorkState(ctx.world).open;
  if (!open) return null;
  for (const t of open.teams) {
    const staff = staffOf(ctx.world, t.worldTeamId, ctx.level);
    const seat = staff ? userSeat(ctx.world, staff) : null;
    if (!staff || !seat) continue;
    const a = ladder.weekScreen(ladder.seatDutyList(staff, seat.seatId), t.kind).find((x) => x.duty.id === dutyId);
    if (!a || a.ownership === 'observe') return null;
    return { task: truthFor(ctx, open, t, seat).task(a.duty), seat };
  }
  return null;
}

/** The blank form of one of the user's tasks (answers held back), or null. */
export function userForm(ctx: StaffWeekContext, dutyId: string): ladder.WorkForm | null {
  const u = userTask(ctx, dutyId);
  return u ? ladder.blankForm(u.task, u.seat.rung) : null;
}

export type HandInResult = 'ok' | 'not_yours' | 'wrong_shape';

/** The user hands in one task's work for the open week. A later hand-in of the same task replaces the earlier one. */
export function handIn(ctx: StaffWeekContext, dutyId: string, sub: ladder.Submission): HandInResult {
  const u = userTask(ctx, dutyId);
  if (!u) return 'not_yours';
  if (!ladder.fits(u.task, sub)) return 'wrong_shape';
  const st = staffWorkState(ctx.world);
  ctx.world.systemState.set(STAFF_WORK_KEY, { ...st, handedIn: { ...st.handedIn, [dutyId]: sub } });
  return 'ok';
}

/** Grades the open week for every staff: AI workers, and the user's hand-ins in his seat. */
function closeWeek(ctx: StaffWeekContext, st: StaffWorkState): StaffWorkState {
  const open = st.open;
  if (!open) return st;
  const w = ctx.world;
  const record: Record<string, Record<string, FamilyRecord>> = Object.fromEntries(Object.entries(st.record).map(([k, v]) => [k, { ...v }]));
  let userWeek: UserWeek | null = null;
  const meta: ladder.DraftMeta = { date: w.date, competitionId: null, tier: 1, source: 'sim' };
  const films: FilmCache = new Map();
  for (const t of open.teams) {
    const staff = staffOf(w, t.worldTeamId, ctx.level);
    if (!staff) continue;
    const mine = userSeat(w, staff);
    const late: string[] = [];
    const handed = new Map(Object.entries(st.handedIn));
    const profiles = new Map<number, number>();
    for (const s of staff.seats) if (s.holderPersonId !== null) profiles.set(s.seatId, profileOf(w, ctx.level, s.holderPersonId, s).behavior.evaluation);
    const run = ladder.runStaffWeek({
      staff, kind: t.kind, meta,
      truth: (seat) => truthFor(ctx, open, t, seat, films),
      judge: (seat) => judgeOf(w, ctx.level, staff, seat, open),
      stream: stream(w.seed, 'career', [STREAM, 'ai', open.season, open.worldWeek, t.worldTeamId]),
      accuracy: (seatId) => ladder.aiAccuracy(profiles.get(seatId) ?? 0),
      ...(mine ? { user: { seatId: mine.seatId, worker: ladder.deskWorker(handed, late) } } : {}),
    });
    for (const s of run.seats) {
      for (const p of s.result.products) addRecord(record, s.personId, DUTY_FAMILY.get(p.dutyId) ?? p.dutyId, p.grade, p.hours);
      if (mine && s.seatId === mine.seatId) {
        const lateSet = new Set(late);
        userWeek = {
          season: open.season, worldWeek: open.worldWeek, seatId: s.seatId, hours: s.result.hours,
          products: s.result.products.map((p) => ({
            dutyId: p.dutyId, grade: p.grade === null ? null : Math.round(p.grade * 10) / 10, truthScore: p.truthScore === null ? null : Math.round(p.truthScore * 10) / 10,
            bossScore: p.bossScore === null ? null : Math.round(p.bossScore * 10) / 10, pending: p.pending, hours: p.hours, late: lateSet.has(p.dutyId), used: p.used,
          })),
        };
      }
    }
  }
  const userWeeks = userWeek ? [...st.userWeeks, userWeek].slice(-USER_WEEKS_KEPT) : st.userWeeks;
  return { ...st, open: null, handedIn: {}, record, userWeeks };
}

/**
 * The weekly pass of the staff work week: the week opened at the last pass is graded, and the coming week opens.
 * Returns the user's graded week when he had one.
 */
export function runStaffWorkWeek(ctx: StaffWeekContext): UserWeek | null {
  const before = staffWorkState(ctx.world);
  const closed = closeWeek(ctx, before);
  const graded = closed.userWeeks.length > 0 && closed.userWeeks !== before.userWeeks ? closed.userWeeks[closed.userWeeks.length - 1]! : null;
  const { plan: _done, ...rest } = closed;
  ctx.world.systemState.set(STAFF_WORK_KEY, { ...rest, open: openWeek(ctx) });
  const mine = userTasks(ctx);
  if (mine) {
    const plan: UserPlan = {
      seatId: mine.seatId, teamId: mine.teamId,
      tasks: mine.tasks.filter((t) => t.ownership !== 'observe').map((t) => ({ dutyId: t.dutyId, kind: t.kind, day: t.due?.day ?? null, hours: t.hours })),
    };
    ctx.world.systemState.set(STAFF_WORK_KEY, { ...staffWorkState(ctx.world), plan });
  }
  return graded;
}

/** Fields of a tag row the scouting report can take back (S3.3.1 tag row to the charted row, H2.1.2 rule 6). */
const NONE = 'none';
const orNull = (x: string): string | null => (x === NONE ? null : x);
const HASHES: ReadonlySet<string> = new Set(['left', 'middle', 'right']);

/**
 * One tag row as the charted row's fields (SW-8). Down and hash are taken as typed; distance and field zone are bands
 * and the result is observable, so they stay as charted. A run/pass tag that disagrees with the play's kind turns
 * a pass into a plain run or a run into a dropback pass; pressure "none" or "five_plus" leaves no design.
 */
export function tagsFromRow(row: ladder.AnswerRow, play: ladder.FilmPlay): preparation.UserTags {
  const out: Record<string, unknown> = {};
  const put = (field: string, to: string, f: (x: string) => unknown = orNull) => { const x = row[field]; if (x !== null && x !== undefined) out[to] = f(x); };
  const down = row['down'];
  if (down != null && /^[1-4]$/.test(down)) out['down'] = Number(down);
  const hash = row['hash'];
  if (hash != null && HASHES.has(hash)) out['hash'] = hash;
  put('personnel', 'personnel', (x) => x);
  put('formation', 'formation'); put('motion', 'motion'); put('concept', 'concept'); put('protection', 'protection'); put('front', 'front');
  put('coveragePost', 'coverageFamily');
  put('pressure', 'pressureDesign', (x) => (x === NONE || x === 'five_plus' ? null : x));
  const rp = row['runPass'];
  if (rp === 'run' && ladder.runPass(play) === 'pass') out['playKind'] = 'run';
  if (rp === 'pass' && ladder.runPass(play) === 'run') out['playKind'] = 'dropback_pass';
  return out as preparation.UserTags;
}

/**
 * The user's handed-in breakdown of a coming opponent, by play ref, for the opponent study (S3.3.1 rule 4). Null
 * when he has no tagging duty this week for that opponent or has not handed it in (the staff's tags stand, rule 5).
 */
export function opponentTagsOf(ctx: StaffWeekContext, opponentSeasonId: number): ReadonlyMap<string, preparation.UserTags> | null {
  const st = staffWorkState(ctx.world);
  const open = st.open;
  if (!open) return null;
  for (const t of open.teams) {
    if (t.opponentSeasonId !== opponentSeasonId) continue;
    const staff = staffOf(ctx.world, t.worldTeamId, ctx.level);
    const seat = staff ? userSeat(ctx.world, staff) : null;
    if (!staff || !seat) continue;
    const list = ladder.weekScreen(ladder.seatDutyList(staff, seat.seatId), t.kind);
    for (const a of list) {
      if (a.duty.kind !== 'tagging' || a.ownership === 'observe') continue;
      const sub = st.handedIn[a.duty.id];
      if (!sub || sub.kind !== 'rows') continue;
      const fw = filmWeek(ctx.season.film, open.season, open.filmBeforeWeek, t.seasonTeamId, t.opponentSeasonId);
      const refs = ladder.taggingRefs(fw, sideOf(seat));
      const byRef = new Map(fw.opponentRecent.map((p) => [p.ref, p] as const));
      const out = new Map<string, preparation.UserTags>();
      refs.forEach((ref, i) => {
        const row = sub.answers[i], play = byRef.get(ref);
        if (!row || !play) return;
        const tags = tagsFromRow(row, play);
        if (Object.keys(tags).length > 0) out.set(ref, tags);
      });
      return out.size > 0 ? out : null;
    }
  }
  return null;
}

/** A person's demonstrated record by duty family: mean grade, products graded and hours (for boss reviews and the market). */
export function workRecordOf(w: LiveWorld, personId: number): Readonly<Record<string, { readonly mean: number | null; readonly n: number; readonly hours: number }>> {
  const r = staffWorkState(w).record[String(personId)] ?? {};
  return Object.fromEntries(Object.entries(r).map(([f, x]) => [f, { mean: x.n === 0 ? null : x.sum / x.n, n: x.n, hours: x.hours }]));
}
