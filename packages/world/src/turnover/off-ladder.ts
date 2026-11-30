// Off-ladder staff turnover (S1.1.1 `onLadder: false` seats; E2.3.4 rule 4 retirement; K7.6.1 searches; L5, T9 bosses).
// Before this step nobody ever left an off-ladder chair except when a club folded: strength staff, game management,
// general managers, clinicians, analytics and the club's owner, athletic director and president held their seats for
// life. Once a season, after the coach step's offseason (C4: coaching changes first), every held seat takes one exit
// draw, the leaver goes to that chair's pool, and the open seats are filled: from the pool of people who last held the
// same chair elsewhere, then (head strength coach only) by promoting the club's own strength assistant, then with a
// newcomer to the job from the people generator (the field entering the profession).
//
// OL-01. Exit chance per seat and season: 1 - (1 - role)(1 - follow)(1 - retire). `role` is the chair's yearly leave
//   rate for every reason but age and a new head coach (`offLadder.exit.*`), `follow` applies only to chairs the head
//   coach appoints (positions.json `appointer: head_coach`) when the club's head coach changed since the last cycle
//   (`offLadder.followHead`), and `retire` is the same age hazard coaches use (`market.retireHazard`, E2.3.4 rule 4).
// OL-02. Owner, athletic director and president: the club record's boss field is the chair (appointerOf reads it). The
//   founding also filled an off-ladder seat with that title with a second person; the first cycle seats the boss
//   there and sends the second person to the chair's pool, so one person holds each boss chair from then on.
// OL-03. Pools `staff_pool:<positionId>` drain like the coach pool: retirement by age and years without a job, and
//   leaving football after `career.jobCyclesBeforeLeaving` cycles unsigned (X12.1.2).
// OL-04. Bound only where asked (`movesStep(b, roster, { offLadder })`): the master history bake is fixed and its
//   reruns never change, so history runs keep the old behaviour.
import { DMATH, deriveSeed, seedToHex, stream } from '@gm/engine-core';
import { market, positions } from '@gm/career';
import { generator } from '@gm/people';
import { possible, type EventTypeDef, type PersonRecord, type TeamRecord, type WorldTier } from '@gm/schema';
import { BOSS_ROLE, GROUP_OF_CASCADE, seatAge, triangularAge, type OffLadderSeat } from '../generation/founding.ts';
import type { PersonNameSource } from '../generation/content.ts';
import { param as genParam } from '../generation/params.ts';
import { isActive } from '../loop/lifecycle.ts';
import { param as loopParam } from '../loop/params.ts';
import { STAFF_POOL_PREFIX } from '../loop/types.ts';
import type { LiveWorld, StepContext, StepHandler } from '../loop/types.ts';
import { ageIn, levelOfTeam } from './binding.ts';
import { param } from './params.ts';

export const OFF_LADDER_STATE = 'world.turnover.offLadder';
export const STREAM_OFF_LADDER = 'world.turnover.offLadder';
/** The per-chair pools' name prefix, owned by the loop so its validator can tell them from population pools. */
export { STAFF_POOL_PREFIX };
export const OFF_LADDER_LEFT = 'off_ladder_left';
export const OFF_LADDER_FILLED = 'off_ladder_filled';

const HEAD = 'pos:head_coach';
const STRENGTH_HEAD = 'pos:strength_head';
const STRENGTH_ASSISTANT = 'pos:strength_assistant';

const CONSUMERS = ['world.turnover', 'front-office.gm', 'league.history'];
export const OFF_LADDER_EVENT_TYPES: readonly EventTypeDef[] = [
  // A holder leaves an off-ladder chair. `reason` is retired, followed_head (a new head coach brought his own) or left.
  { id: OFF_LADDER_LEFT, family: 'career', payloadSchema: { seatId: 'id', reason: 'string' }, witnessRule: 'public', lineTemplate: 'event.off_ladder_left', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: CONSUMERS, compactable: false },
  // An open off-ladder chair is filled. `route` is pool (held the chair elsewhere), promoted or newcomer.
  { id: OFF_LADDER_FILLED, family: 'career', payloadSchema: { seatId: 'id', route: 'string' }, witnessRule: 'public', lineTemplate: 'event.off_ladder_filled', harmClass: 'none', importedAllowed: true, minTier: 3, consumers: CONSUMERS, compactable: false },
];

/** Boss chairs whose holder is the club record's own field (OL-02). */
const BOSS_FIELD: Readonly<Record<string, keyof typeof BOSS_ROLE>> = {
  'pos:owner': 'owner', 'pos:athletic_director': 'athletic_director', 'pos:president': 'president',
};

/** The leave-rate parameter of each chair (OL-01). */
export const EXIT_PARAM: Readonly<Record<string, string>> = {
  'pos:general_manager': 'offLadder.exit.generalManager',
  'pos:owner': 'offLadder.exit.owner',
  'pos:athletic_director': 'offLadder.exit.athleticDirector',
  'pos:president': 'offLadder.exit.president',
  'pos:strength_head': 'offLadder.exit.strengthHead',
  'pos:strength_assistant': 'offLadder.exit.strengthAssistant',
  'pos:game_management': 'offLadder.exit.gameManagement',
  'pos:head_athletic_trainer': 'offLadder.exit.headAthleticTrainer',
  'pos:team_physician': 'offLadder.exit.teamPhysician',
  'pos:sports_science_director': 'offLadder.exit.sportsScienceDirector',
  'pos:analytics_director': 'offLadder.exit.analyticsDirector',
};

/** What the step keeps between passes. Plain data and maps. */
export interface OffLadderState {
  /** The season the last cycle ran for (null before the first pass). */
  season: number | null;
  /** Team id to its head coach at the last cycle. */
  readonly heads: Map<number, number | null>;
  /** Pool person id to the season he went out of a chair. */
  readonly outSince: Map<number, number>;
  /** Person id to the level (pro, college) of the last off-ladder chair he held, so a pool fills its own level first. */
  readonly lastLevel: Map<number, string>;
  /** `season|positionId|reason` to count (leavers by reason, fills by route), for calibration and history. */
  readonly changes: Map<string, number>;
}

export function offLadderState(world: LiveWorld): OffLadderState {
  let s = world.systemState.get(OFF_LADDER_STATE) as OffLadderState | undefined;
  if (!s) {
    s = { season: null, heads: new Map(), outSince: new Map(), lastLevel: new Map(), changes: new Map() };
    world.systemState.set(OFF_LADDER_STATE, s);
  }
  return s;
}

export interface OffLadderOptions {
  /** Names for newcomers (the world's name source). Without it a newcomer comes from the coach entry pool or the chair stays open. */
  readonly names?: PersonNameSource;
}

const appointedByHead = (positionId: string): boolean => positions.CATALOGUE.position(positionId).definition.appointer === 'head_coach';

function headOf(world: LiveWorld, teamId: number): number | null {
  let out: number | null = null;
  for (const j of world.jobs.values()) if (j.teamId === teamId && j.positionId === HEAD && j.holderPersonId !== null) { out = j.holderPersonId; break; }
  return out;
}

function bossField(positionId: string): 'ownerPersonId' | 'athleticDirectorPersonId' | 'presidentPersonId' | null {
  const b = BOSS_FIELD[positionId];
  return b ? BOSS_ROLE[b].field : null;
}

interface Cycle {
  readonly ctx: StepContext;
  readonly world: LiveWorld;
  readonly st: OffLadderState;
  readonly season: number;
  readonly opts: OffLadderOptions;
  readonly digest: Record<string, number>;
  /** People who left a chair on a team this cycle, so the same club does not rehire them at once. */
  readonly leftTeam: Map<number, number>;
}

const bump = (c: Cycle, positionId: string, what: string): void => {
  const k = `${c.season}|${positionId}|${what}`;
  c.st.changes.set(k, (c.st.changes.get(k) ?? 0) + 1);
  c.digest[`offLadder_${what}`] = (c.digest[`offLadder_${what}`] ?? 0) + 1;
};

function emit(c: Cycle, type: string, teamId: number, personId: number, payload: Record<string, string | number>): void {
  const tier = c.ctx.tierOfTeam(teamId);
  if (tier > 3) return;
  c.ctx.emit({ type, date: c.world.date, teamId, actors: [{ personId, role: 'subject' }], subjects: [{ kind: 'person', id: personId }], payload, witnesses: { kind: 'public' }, tier: tier as WorldTier });
}

const poolName = (positionId: string): string => `${STAFF_POOL_PREFIX}${positionId}`;

function toPool(c: Cycle, positionId: string, personId: number, teamId: number): void {
  c.st.lastLevel.set(personId, levelOfTeam(c.world, teamId));
  const name = poolName(positionId);
  const pool = c.world.pools.get(name) ?? [];
  if (!pool.includes(personId)) pool.push(personId);
  c.world.pools.set(name, pool);
  c.st.outSince.set(personId, c.season);
}

function fromPool(c: Cycle, positionId: string, personId: number): void {
  const name = poolName(positionId);
  const pool = c.world.pools.get(name);
  if (pool) c.world.pools.set(name, pool.filter((x) => x !== personId));
  c.st.outSince.delete(personId);
}


function teamOf(world: LiveWorld, teamId: number): TeamRecord | undefined {
  return world.teams.find((t) => t.id === teamId);
}

/** OL-02: the boss chairs read the club record; seat the boss in his off-ladder seat, the duplicate to the pool. */
function syncBossSeats(c: Cycle): void {
  for (const seat of [...c.world.offLadder.values()].sort((a, b) => a.seatId - b.seatId)) {
    const field = bossField(seat.positionId);
    if (!field) continue;
    const t = teamOf(c.world, seat.teamId);
    const boss = t?.[field] ?? null;
    if (boss === null || boss === seat.holderPersonId) continue;
    if (seat.holderPersonId !== null && seat.holderPersonId !== c.world.userPersonId) toPool(c, seat.positionId, seat.holderPersonId, seat.teamId);
    c.world.offLadder.set(seat.seatId, { ...seat, holderPersonId: boss, holderSince: c.world.date });
  }
}

function exitChance(c: Cycle, seat: OffLadderSeat, p: PersonRecord, headChanged: boolean): { p: number; role: number; follow: number; retire: number } {
  const role = param(EXIT_PARAM[seat.positionId] ?? 'offLadder.exit.default');
  const follow = headChanged && appointedByHead(seat.positionId) ? param('offLadder.followHead') : 0;
  const retire = possible(market.retireHazard({ age: ageIn(p, c.season), yearsWithoutJob: 0, healthBurden: 0, wealthIndependence: 0, importedReal: p.origin === 'imported' }));
  return { p: 1 - (1 - role) * (1 - follow) * (1 - retire), role, follow, retire };
}

/** One exit draw per held seat (OL-01). Returns the seats left open, in seat order. */
function exits(c: Cycle, changedHeads: ReadonlySet<number>): OffLadderSeat[] {
  const open: OffLadderSeat[] = [];
  for (const seat of [...c.world.offLadder.values()].sort((a, b) => a.seatId - b.seatId)) {
    if (!isActive(c.world, seat.teamId)) continue;
    const id = seat.holderPersonId;
    if (id === null) { open.push(seat); continue; }
    if (id === c.world.userPersonId) continue;
    const p = c.world.people.get(id);
    if (!p) continue;
    const ch = exitChance(c, seat, p, changedHeads.has(seat.teamId));
    const s = stream(c.world.seed, STREAM_OFF_LADDER, ['exit', seat.seatId, c.season]);
    if (!s.chance(ch.p)) continue;
    // Which of the three causes it was, in proportion to their chances (the same draw stream, next value).
    const u = s.uniform() * (ch.role + ch.follow + ch.retire);
    const reason = u < ch.retire ? 'retired' : u < ch.retire + ch.follow ? 'followed_head' : 'left';
    const vacated = { ...seat, holderPersonId: null, holderSince: null };
    c.world.offLadder.set(seat.seatId, vacated);
    const field = bossField(seat.positionId);
    const t = field ? teamOf(c.world, seat.teamId) : undefined;
    if (field && t && t[field] === id) t[field] = null;
    emit(c, OFF_LADDER_LEFT, seat.teamId, id, { seatId: seat.seatId, reason });
    bump(c, seat.positionId, reason);
    c.leftTeam.set(id, seat.teamId);
    if (reason === 'retired') c.ctx.markOutOfFootball(id);
    else toPool(c, seat.positionId, id, seat.teamId);
    open.push(vacated);
  }
  return open;
}

function levelOf(c: Cycle, teamId: number): string {
  return levelOfTeam(c.world, teamId);
}

/** A pool person for the seat, same level first (OL-03), never back to the club he left this cycle. */
function pickFromPool(c: Cycle, seat: OffLadderSeat): number | null {
  const level = levelOf(c, seat.teamId);
  const ids = (c.world.pools.get(poolName(seat.positionId)) ?? [])
    .filter((id) => c.world.status.get(id) === 'active' && id !== c.world.userPersonId && c.leftTeam.get(id) !== seat.teamId)
    .sort((a, b) => a - b);
  if (ids.length === 0) return null;
  const lastLevel = c.st.lastLevel;
  const same = ids.filter((id) => lastLevel.get(id) === level);
  const from = same.length > 0 ? same : ids;
  return from[stream(c.world.seed, STREAM_OFF_LADDER, ['pool', seat.seatId, c.season]).int(0, from.length - 1)]!;
}

function promoteAssistant(c: Cycle, seat: OffLadderSeat): OffLadderSeat | null {
  if (seat.positionId !== STRENGTH_HEAD) return null;
  const mates = [...c.world.offLadder.values()]
    .filter((s) => s.teamId === seat.teamId && s.positionId === STRENGTH_ASSISTANT && s.holderPersonId !== null && s.holderPersonId !== c.world.userPersonId)
    .sort((a, b) => (a.holderSince?.seasonYear ?? 0) - (b.holderSince?.seasonYear ?? 0) || (a.holderSince?.dayIndex ?? 0) - (b.holderSince?.dayIndex ?? 0) || a.seatId - b.seatId);
  return mates[0] ?? null;
}

/** A newcomer to the job from the people generator, aged as the founding ages that chair (X10.2.2). */
function newcomer(c: Cycle, seat: OffLadderSeat): number | null {
  const names = c.opts.names;
  const s = stream(c.world.seed, STREAM_OFF_LADDER, ['newcomer', seat.seatId, c.season]);
  if (!names) {
    // No name source bound: a would-be coach from the entry pool, else the chair stays open (vacantProfile reads it).
    const pool = (c.world.pools.get('coach_staff_entry') ?? []).filter((id) => c.world.status.get(id) === 'active' && id !== c.world.userPersonId).sort((a, b) => a - b);
    if (pool.length === 0) return null;
    const id = pool[s.int(0, pool.length - 1)]!;
    c.world.pools.set('coach_staff_entry', (c.world.pools.get('coach_staff_entry') ?? []).filter((x) => x !== id));
    return id;
  }
  const boss = BOSS_FIELD[seat.positionId];
  const kind = positions.CATALOGUE.position(seat.positionId).cascadeKind;
  const age = boss
    ? triangularAge(s, genParam('age.bossMin'), genParam('age.bossMode'), genParam('age.bossMax'))
    : seatAge(s, kind, null);
  const role: PersonRecord['roles'][number] = boss ? BOSS_ROLE[boss].role : 'staff';
  const group = boss ? BOSS_ROLE[boss].group : GROUP_OF_CASCADE[kind];
  const placeId = c.world.placeOfTeam.get(seat.teamId);
  const homeRegion = c.world.places.find((p) => p.id === placeId)?.region ?? 'region';
  const personId = c.world.nextIds.person!++;
  const rnd: generator.GeneratorRandom = {
    open: (name, scope) => stream(c.world.seed, name, scope),
    seedHex: (name, scope) => seedToHex(deriveSeed(c.world.seed, name, scope)),
    math: DMATH,
  };
  const p = generator.generateNonPlayer({
    personId, roles: [role], group, ageYears: age, seasonYear: c.season,
    classKey: { classYear: c.season, classType: `off_ladder:${seat.seatId}`, slotIndex: 0 },
    homeRegion, hometown: null, name: names(s, c.season - age),
  }, rnd);
  c.world.people.set(p.id, p);
  c.world.status.set(p.id, 'active');
  return p.id;
}

function seatPerson(c: Cycle, seat: OffLadderSeat, personId: number, route: string): void {
  c.world.offLadder.set(seat.seatId, { ...seat, holderPersonId: personId, holderSince: c.world.date });
  const field = bossField(seat.positionId);
  const t = field ? teamOf(c.world, seat.teamId) : undefined;
  if (field && t) t[field] = personId;
  c.st.lastLevel.set(personId, levelOf(c, seat.teamId));
  emit(c, OFF_LADDER_FILLED, seat.teamId, personId, { seatId: seat.seatId, route });
  bump(c, seat.positionId, `filled_${route}`);
}

/** Fill every open seat (pool, promotion, newcomer); a promotion opens the assistant seat, filled in turn. */
function fills(c: Cycle, open: OffLadderSeat[]): void {
  const queue = [...open];
  while (queue.length > 0) {
    const seat = c.world.offLadder.get(queue.shift()!.seatId);
    if (!seat || seat.holderPersonId !== null || !isActive(c.world, seat.teamId)) continue;
    const pooled = pickFromPool(c, seat);
    if (pooled !== null) { fromPool(c, seat.positionId, pooled); seatPerson(c, seat, pooled, 'pool'); continue; }
    const mate = promoteAssistant(c, seat);
    if (mate) {
      const id = mate.holderPersonId!;
      const opened = { ...mate, holderPersonId: null, holderSince: null };
      c.world.offLadder.set(mate.seatId, opened);
      seatPerson(c, seat, id, 'promoted');
      queue.push(opened);
      continue;
    }
    const fresh = newcomer(c, seat);
    if (fresh !== null) seatPerson(c, seat, fresh, 'newcomer');
    else bump(c, seat.positionId, 'left_open');
  }
}

/** OL-03: pool people retire by age and years out, or leave football after the unsigned cycles. */
function drainPools(c: Cycle): void {
  const cycles = loopParam('career.jobCyclesBeforeLeaving');
  for (const name of [...c.world.pools.keys()].filter((n) => n.startsWith(STAFF_POOL_PREFIX)).sort()) {
    const positionId = name.slice(STAFF_POOL_PREFIX.length);
    for (const id of [...(c.world.pools.get(name) ?? [])].sort((a, b) => a - b)) {
      const p = c.world.people.get(id);
      if (!p || c.world.status.get(id) !== 'active') { fromPool(c, positionId, id); continue; }
      const out = c.st.outSince.get(id) ?? c.season;
      const years = c.season - out;
      if (years === 0) continue;
      const h = possible(market.retireHazard({ age: ageIn(p, c.season), yearsWithoutJob: years, healthBurden: 0, wealthIndependence: 0, importedReal: p.origin === 'imported' }));
      const retire = stream(c.world.seed, STREAM_OFF_LADDER, ['pool_retire', id, c.season]).chance(h);
      if (!retire && years < cycles) continue;
      fromPool(c, positionId, id);
      c.ctx.markOutOfFootball(id);
      bump(c, positionId, retire ? 'pool_retired' : 'pool_left');
    }
  }
}

/**
 * The off-ladder turnover step. Bind it after the coach step in the K7 `moves` step (`movesStep(b, roster,
 * { offLadder: {...} })`). It acts on the first pass of each season; the first pass of the world only notes
 * the head coaches and seats the bosses (OL-02).
 */
export function offLadderStep(opts: OffLadderOptions = {}): StepHandler {
  return (ctx) => {
    const { world } = ctx;
    const st = offLadderState(world);
    const season = world.date.seasonYear;
    if (st.season === season) return {};
    const c: Cycle = { ctx, world, st, season, opts, digest: {}, leftTeam: new Map() };
    syncBossSeats(c);
    const changed = new Set<number>();
    for (const t of [...world.teams].sort((a, b) => a.id - b.id)) {
      if (!isActive(world, t.id)) continue;
      const head = headOf(world, t.id);
      if (st.season !== null && st.heads.has(t.id) && st.heads.get(t.id) !== head) changed.add(t.id);
      st.heads.set(t.id, head);
    }
    if (st.season !== null) {
      drainPools(c);
      fills(c, exits(c, changed));
    }
    st.season = season;
    return { offLadderCycle: 1, offLadderHeadChanges: changed.size, ...c.digest };
  };
}
