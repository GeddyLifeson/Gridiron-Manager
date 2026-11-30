// What an owner's request or grant does to the world (L5.1.3 comply, L5.1.4 grants). owner-office.ts decides when;
// this file makes the change on the live world's own records, so the depth chart the season plays from, the staff
// the turnover and the staff week read, and the team record all move.
//
// Decisions (OO-n, also in DECISIONS.md):
// OO-6 complying with "play this player" moves him to the top of the first depth list he is on (the unit order of
//      the chart); complying partly moves him up one place. A player on no list is added to the end of the list of
//      the first job whose players share his position, so the request still lands on the chart.
// OO-7 complying with "fire this assistant" vacates every seat he holds on the club and sends him to the coach pool,
//      as the world's own firings do (turnover vacatePerson). The world's hiring fills the seat.
// OO-8 complying with "hire this coach" seats the named coach in the club's best open assistant seat (highest rung,
//      then lowest id), or in a new seat of the club's own lowest pooled row when none is open (OO-9). Complying
//      partly seats him in the lowest open or new seat.
// OO-9 a staff seat (an ask's "staff slot", or a hire with no open seat) is one more seat of a pooled catalogue row
//      the club already has, paid a salary (no student or intern seats), inside the row's seat range, and only on rows with no league staff limit key
//      (X8.1.2: countable college coaches stay inside the rule-set cap). The seat starts open.
// OO-10 a staff budget grant moves the club one resource band up (X9.1.1 low, middle, top) and opens the pooled seats
//      the new band fills (positions `pooledCount`) above what the club has, on rows with no limit key.
import { positions } from '@gm/career';
import { money, type loop } from '@gm/world';
import type { JobRecord, TeamRecord } from '@gm/schema';
import { DEPTH_CHART_KEY, seatChart } from './team-depth.ts';

type LiveWorld = loop.LiveWorld;

const HEAD = 'pos:head_coach';
const COACH_POOL = 'coach_pool';
const BANDS: readonly TeamRecord['resourceBand'][] = ['low', 'middle', 'top'];

// ---- depth chart (play_player) ---------------------------------------------------------------------------

export interface DepthMove { readonly unitId: string; readonly job: string; readonly from: number; readonly to: number }

/** OO-6: moves the player up the seat club's saved chart; returns the move made, or null when he is not on the roster. */
export function promotePlayer(world: LiveWorld, teamId: number, personId: number, fully: boolean): DepthMove | null {
  if (!(world.rosters.get(teamId) ?? []).includes(personId)) return null;
  const chart = seatChart(world, teamId);
  const units: Record<string, Record<string, readonly number[]>> = Object.fromEntries(Object.entries(chart.units).map(([u, l]) => [u, { ...l }]));
  for (const [unitId, lists] of Object.entries(units)) {
    for (const [job, ids] of Object.entries(lists)) {
      const at = ids.indexOf(personId);
      if (at < 0) continue;
      const to = fully ? 0 : Math.max(0, at - 1);
      const next = ids.filter((x) => x !== personId);
      next.splice(to, 0, personId);
      units[unitId]![job] = next;
      world.systemState.set(DEPTH_CHART_KEY, { teamId, chart: { ...chart, units } });
      return { unitId, job, from: at, to };
    }
  }
  // Not on any list: add him behind the players of his position on the first list that holds one.
  const pos = (id: number) => (world.people.get(id) as { playing?: { position?: string } } | undefined)?.playing?.position ?? '';
  const mine = pos(personId);
  for (const [unitId, lists] of Object.entries(units)) {
    for (const [job, ids] of Object.entries(lists)) {
      if (mine === '' || !ids.some((x) => pos(x) === mine)) continue;
      const to = fully ? 0 : ids.length;
      const next = [...ids];
      next.splice(to, 0, personId);
      units[unitId]![job] = next;
      world.systemState.set(DEPTH_CHART_KEY, { teamId, chart: { ...chart, units } });
      return { unitId, job, from: -1, to };
    }
  }
  return null;
}

/** Backups on the club's chart (listed below first on some list), for the boss to name. Sorted by id. */
export function chartBackups(world: LiveWorld, teamId: number): number[] {
  const chart = seatChart(world, teamId);
  const starters = new Set<number>();
  const listed = new Set<number>();
  for (const lists of Object.values(chart.units)) for (const ids of Object.values(lists)) ids.forEach((id, i) => { listed.add(id); if (i === 0) starters.add(id); });
  return [...listed].filter((id) => !starters.has(id)).sort((a, b) => a - b);
}

// ---- staff (fire_staff, hire_staff, staff slots, staff budget) -------------------------------------------

function teamJobs(world: LiveWorld, teamId: number): JobRecord[] {
  return [...world.jobs.values()].filter((j) => j.teamId === teamId).sort((a, b) => a.id - b.id);
}

function pool(world: LiveWorld, name: string): number[] {
  const p = world.pools.get(name) ?? [];
  world.pools.set(name, p);
  return p;
}

/** OO-7: vacates every seat the person holds on the club (never the head chair); returns the job ids vacated. */
export function fireStaff(world: LiveWorld, teamId: number, personId: number): number[] {
  const held = teamJobs(world, teamId).filter((j) => j.holderPersonId === personId && j.positionId !== HEAD);
  for (const j of held) world.jobs.set(j.id, { ...j, holderPersonId: null, holderSince: null, vacantSince: world.date, holding: 'permanent', namedDeputyPersonId: null });
  if (held.length > 0) {
    const p = pool(world, COACH_POOL);
    if (!p.includes(personId)) p.push(personId);
  }
  return held.map((j) => j.id);
}

/** Pooled rows the club has seats of, with no league limit key, and how many seats each holds (OO-9). */
function openableRows(world: LiveWorld, teamId: number): { row: positions.CatalogueRow; have: number; template: JobRecord }[] {
  const byRow = new Map<string, { row: positions.CatalogueRow; have: number; template: JobRecord }>();
  for (const j of teamJobs(world, teamId)) {
    let row: positions.CatalogueRow;
    try { row = positions.CATALOGUE.job(j.catalogueId); } catch { continue; }
    if (!row.pooled || row.limitKey !== null || !row.onStaff || row.paid !== 'salary') continue;
    const hit = byRow.get(row.id);
    if (hit) hit.have += 1;
    else byRow.set(row.id, { row, have: 1, template: j });
  }
  return [...byRow.values()].sort((a, b) => (a.row.rung ?? 99) - (b.row.rung ?? 99) || a.template.id - b.template.id);
}

function newSeat(world: LiveWorld, template: JobRecord): JobRecord {
  const ids = world.nextIds as Record<string, number>;
  const id = ids.job ?? Math.max(0, ...world.jobs.keys()) + 1;
  ids.job = id + 1;
  const j: JobRecord = { ...template, id, holderPersonId: null, holderSince: null, vacantSince: world.date, namedDeputyPersonId: null, holding: 'permanent', callsPlays: false };
  world.jobs.set(id, j);
  return j;
}

/** The seat a staff slot would open (the lowest pooled row with room), or null when every such row is full. */
export function staffSlotTemplate(world: LiveWorld, teamId: number): JobRecord | null {
  return openableRows(world, teamId).find((r) => r.have < r.row.seats[1])?.template ?? null;
}

/** OO-9: opens one more seat; returns it, or null when no row has room. */
export function openStaffSlot(world: LiveWorld, teamId: number): JobRecord | null {
  const t = staffSlotTemplate(world, teamId);
  return t ? newSeat(world, t) : null;
}

/** OO-8: seats a coach from the pool on the club; returns the job he took, or null when nothing could be opened. */
export function hireStaff(world: LiveWorld, teamId: number, personId: number, best: boolean): JobRecord | null {
  const open = teamJobs(world, teamId).filter((j) => j.holderPersonId === null && j.positionId !== HEAD)
    .sort((a, b) => (best ? b.rung - a.rung : a.rung - b.rung) || a.id - b.id);
  const seat = open[0] ?? openStaffSlot(world, teamId);
  if (!seat) return null;
  const taken: JobRecord = { ...seat, holderPersonId: personId, holderSince: world.date, vacantSince: null, holding: 'permanent' };
  world.jobs.set(seat.id, taken);
  for (const [name, ids] of world.pools) if (ids.includes(personId)) world.pools.set(name, ids.filter((x) => x !== personId));
  return taken;
}

/** A coach in the pool the boss can name (keyed pick by the caller's index), or null when the pool is empty. */
export function poolCoaches(world: LiveWorld): number[] {
  return [...(world.pools.get(COACH_POOL) ?? [])].filter((id) => world.status.get(id) === 'active' && id !== world.userPersonId).sort((a, b) => a - b);
}

/** OO-10: the band above the club's, or null at the top. */
export function nextBand(t: TeamRecord): TeamRecord['resourceBand'] | null {
  return BANDS[BANDS.indexOf(t.resourceBand) + 1] ?? null;
}

/** Seats the next band would open: per openable row, the band's fill over what the club has (OO-10). */
export function budgetSeats(world: LiveWorld, teamId: number): JobRecord[] {
  const t = world.teams.find((x) => x.id === teamId);
  const band = t ? nextBand(t) : null;
  if (!band) return [];
  const out: JobRecord[] = [];
  for (const r of openableRows(world, teamId)) {
    const want = positions.pooledCount(r.row, band, null);
    for (let i = r.have; i < want; i += 1) out.push(r.template);
  }
  return out;
}

/** OO-10: raises the club's band and opens the seats it fills; returns the new seats (empty at the top band). */
export function raiseStaffBudget(world: LiveWorld, teamId: number): JobRecord[] {
  const i = world.teams.findIndex((x) => x.id === teamId);
  const t = world.teams[i];
  const band = t ? nextBand(t) : null;
  if (!t || !band) return [];
  const seats = budgetSeats(world, teamId).map((tpl) => newSeat(world, tpl));
  world.teams[i] = { ...t, resourceBand: band };
  return seats;
}

/** Yearly pay of the given seats on the club (money `seatPay`, sourced bands), in cents; unpaid or unknown count 0. */
export function seatsCost(world: LiveWorld, seats: readonly JobRecord[]): number {
  return seats.reduce((s, j) => s + (money.seatPay(world, j) ?? 0), 0);
}
