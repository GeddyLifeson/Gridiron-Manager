// The offseason roster cycle (K7 `moves`, X12.1.1), run on the first weekly pass of a season, after the
// season point has formed the year's cohorts. Order follows the real year (C4): eligibility ends, players
// choose to retire (D8.4.1 path 2), free agency (C8), the draft (C7) in the C7.2.1 selection order,
// undrafted signings (X11.1.1 `undrafted_pool`), the cutdown to the roster limit (M6), and players no
// team wanted for the X12.1.2 number of cycles leave football (D8.4.1 path 1). College programs then sign
// recruits and walk-ons to their limit (T4). Every choice reads observed grades only (K9).
import { stream } from '@gm/engine-core';
import { gm } from '@gm/front-office';
import { compliance, development, draft } from '@gm/league';
import { complianceOf, complianceRules, GENERAL_MANAGER, HEAD_COACH, holderOf, partyOf, setCompliance, sinkFor } from '../compliance/binding.ts';
import { cohorts } from '@gm/people';
import type { RuleSet } from '@gm/schema';
import { applyForfeits } from '../compliance/penalties.ts';
import { contractsOf, lastYear } from '../contracts/state.ts';
import { param as genParam } from '../generation/params.ts';
import { isActive } from '../loop/lifecycle.ts';
import { RELEASED } from '../loop/events.ts';
import { activeRoster } from '../loop/roster-lists.ts';
import { campStage, preseasonOf, setPreseason } from '../loop/preseason.ts';
import { param as loopParam } from '../loop/params.ts';
import type { LiveWorld, StepContext, StepHandler } from '../loop/types.ts';
import { ageIn, gradeContext, levelOfTeam, positionTargets, rosteredSet, specOf, type GradeContext, type Level, type Phase, type PolicyContext, type TurnoverBinding, type AgreedTerms, type TenderedRfa, type OfferSheetBid, type UserOfferSheet } from './binding.ts';
import { hasEligibility } from './development.ts';
import { DRAFT_PICK_TRADED, ELIGIBILITY_ENDED, LEFT_UNSIGNED, PLAYER_DRAFTED, PLAYER_RETIRED, PLAYER_SIGNED, PLAYER_TERMS } from './events.ts';
import { param, RULE_KEY } from './params.ts';
import { aiTradeUp, poolChart, recordFuturePicks, tradedPicksOf, TRADED_PICKS_KEY, type DraftTradeBoard } from './draft-trades.ts';

export const POOL = { proEntry: 'pro_entry_pool', recruits: 'recruit_class', walkOns: 'college_walk_on' } as const;
export const FREE_AGENT_PREFIX = 'free_agents:';
export const STREAM_MOVES = 'world.turnover.moves';

/** A RuleSet over the binding's reader, for the league draft module. A missing key throws when read. */
export function ruleSetOf(b: TurnoverBinding, level: Level, seasonYear: number): RuleSet {
  const num = (k: string): number => {
    const v = b.rule(level, k);
    if (v === undefined) throw new Error(`league ${level} holds no rule ${k}`);
    return v;
  };
  return { id: `world:${level}`, level: level as RuleSet['level'], seasonYear, num, bool: (k) => num(k) !== 0, opt: (k) => String(num(k)), keys: () => [] };
}

const pid = (id: number) => ({ kind: 'person' as const, id });

interface Cycle extends PolicyContext {
  readonly ctx: StepContext;
  readonly world: LiveWorld;
  readonly b: TurnoverBinding;
  readonly season: number;
  readonly grades: GradeContext;
  readonly counts: Record<string, number>;
  readonly draftedRound: Map<number, number>;
  readonly rosterCounts: WeakMap<readonly number[], Map<string, number>>;
}

function bump(c: Cycle, k: string, by = 1): void { c.counts[k] = (c.counts[k] ?? 0) + by; }

function take(world: LiveWorld, name: string): number[] {
  const ids = world.pools.get(name) ?? [];
  world.pools.delete(name);
  return ids;
}

function addFreeAgent(world: LiveWorld, season: number, id: number): void {
  const k = `${FREE_AGENT_PREFIX}${season}`;
  world.pools.set(k, [...(world.pools.get(k) ?? []), id]);
}

function freeAgentPools(world: LiveWorld): string[] {
  return [...world.pools.keys()].filter((k) => k.startsWith(FREE_AGENT_PREFIX)).sort();
}

function available(world: LiveWorld, id: number): boolean {
  return world.status.get(id) === 'active' && !world.outOfFootballSince.has(id) && world.people.get(id)?.playing !== undefined;
}

/** Need of a team at a position: open places against the mix target, as a 0..1 share. */
function needAt(c: Cycle, teamId: number, position: string): number {
  const target = positionTargets(specOf(c.b, c.world, teamId))[position] ?? 0;
  if (target <= 0) return 0;
  const have = positionCounts(c, c.world.rosters.get(teamId) ?? NO_IDS).get(position) ?? 0;
  return Math.max(0, Math.min(1, (target - have) / target));
}

const NO_IDS: readonly number[] = [];
/**
 * Players per position on a roster. Every roster change in this step stores a new array, so the count is
 * cached by the array for the cycle; positions do not change inside the step.
 */
function positionCounts(c: Cycle, roster: readonly number[]): Map<string, number> {
  let m = c.rosterCounts.get(roster);
  if (!m) {
    m = new Map();
    for (const id of roster) {
      const pos = c.world.people.get(id)?.playing?.position;
      if (pos !== undefined) m.set(pos, (m.get(pos) ?? 0) + 1);
    }
    c.rosterCounts.set(roster, m);
  }
  return m;
}

function score(c: Cycle, teamId: number, id: number): number {
  const pos = c.world.people.get(id)!.playing!.position;
  const need = needAt(c, teamId, pos);
  return c.b.policy?.boardScore?.(c.grades, teamId, id, need) ?? c.grades.grade(teamId, id) + param('need.weight') * need;
}

/** Best available for a team from a candidate list: the policy's pick, else the default board (ties to the lower id). */
function best(c: Cycle, teamId: number, ids: readonly number[], phase: Phase): number | null {
  const chosen = c.b.policy?.pick?.(c, teamId, ids, phase) ?? null;
  if (chosen === 'pass') return null;
  if (chosen !== null && ids.includes(chosen)) return chosen;
  let top: number | null = null, topScore = -Infinity;
  for (const id of ids) {
    const s = score(c, teamId, id);
    if (s > topScore || (s === topScore && top !== null && id < top)) { top = id; topScore = s; }
  }
  return top;
}

/** Agreed terms as flat event payload fields the contracts step reads (C8.3). */
function termsPayload(t: AgreedTerms): Record<string, number> {
  return { termsApyCents: t.apyCents, termsYears: t.years, termsGuaranteedYears: t.guaranteedYears };
}

function sign(c: Cycle, teamId: number, id: number, kind: string): void {
  const p = c.world.people.get(id)!;
  if (hasEligibility(c.b.rule, levelOfTeam(c.world, teamId)) && p.playing && p.playing.eligibility.college.clockStartYear === null) {
    const e = p.playing.eligibility;
    c.world.people.set(id, { ...p, playing: { ...p.playing, eligibility: { ...e, college: { ...e.college, clockStartYear: c.season } } } });
  }
  c.world.rosters.set(teamId, [...(c.world.rosters.get(teamId) ?? []), id]);
  c.ctx.emit({ type: PLAYER_SIGNED, date: c.world.date, subjects: [pid(id)], payload: { kind, team: teamId }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(teamId) });
  bump(c, `signed_${kind}`);
}

function release(c: Cycle, teamId: number, id: number, reason: 'cutdown' | 'contract_expired' = 'cutdown'): void {
  c.world.rosters.set(teamId, (c.world.rosters.get(teamId) ?? []).filter((x) => x !== id));
  addFreeAgent(c.world, c.season, id);
  c.ctx.emit({ type: RELEASED, date: c.world.date, subjects: [pid(id)], payload: { reason }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(teamId) });
  bump(c, reason === 'cutdown' ? 'released' : 'let_walk');
}

function leaveFootball(c: Cycle, id: number): void {
  c.ctx.markOutOfFootball(id);
}

/** Teams of a level in the world this season, in id order. */
function teamsAt(c: Cycle, level: Level): number[] { return teamsOfLevel(c.world, level); }

function teamsOfLevel(world: LiveWorld, level: Level): number[] {
  return world.teams.filter((t) => isActive(world, t.id) && levelOfTeam(world, t.id) === level).map((t) => t.id).sort((x, y) => x - y);
}

/** Last season's winning share per team (ties count half, C3). */
function winShares(world: LiveWorld, teamIds: readonly number[]): Map<number, number> {
  const rec = world.seasons.at(-1)?.records ?? {};
  const out = new Map<number, number>();
  for (const id of teamIds) {
    const r = rec[id];
    const g = r ? r.wins + r.losses + r.ties : 0;
    out.set(id, g === 0 ? 0.5 : (r!.wins + r!.ties / 2) / g);
  }
  return out;
}

/** T5: college players whose seasons of competition or eligibility clock are used up leave for the pro entry pool. */
/** X11.1.1: a college player whose seasons of competition or eligibility clock have run out this season. */
function eligibilityDone(world: LiveWorld, id: number, season: number, seasons: number, clock: number | undefined): boolean {
  const p = world.people.get(id);
  const e = p?.playing?.eligibility.college;
  if (!p || !e) return false;
  // A founding player has no clock start on record: his clock started at the first college age.
  const start = e.clockStartYear ?? p.birthDate.seasonYear + genParam('age.collegeFirstYear');
  return e.seasonsOfCompetitionUsed >= seasons || (clock !== undefined && season - start >= clock);
}

/** The college players `endEligibility` moves into the entry pool this cycle, in the order it moves them. */
/** The clubs of the levels that draft (no seasons-of-competition rule): their staffs work the circuit (TO-40). */
export function draftingClubs(world: LiveWorld, b: TurnoverBinding): Set<number> {
  const out = new Set<number>();
  for (const level of Object.keys(b.content.levels).sort() as Level[]) {
    if (b.rule(level, RULE_KEY.seasonsOfCompetition) !== undefined) continue;
    for (const t of teamsOfLevel(world, level)) out.add(t);
  }
  return out;
}

/** This cycle's draft pool: the entry pool plus the college players whose eligibility ends (TO-40 circuit looks). */
function draftPool(world: LiveWorld, b: TurnoverBinding): number[] {
  return [...(world.pools.get(POOL.proEntry) ?? []), ...eligibilityEnding(world, b, world.date.seasonYear)].filter((id) => available(world, id));
}

function eligibilityEnding(world: LiveWorld, b: TurnoverBinding, season: number): number[] {
  const out: number[] = [];
  for (const level of Object.keys(b.content.levels).sort() as Level[]) {
    const seasons = b.rule(level, RULE_KEY.seasonsOfCompetition);
    if (seasons === undefined) continue;
    const clock = b.rule(level, RULE_KEY.clockYears);
    for (const teamId of teamsOfLevel(world, level)) for (const id of world.rosters.get(teamId) ?? []) if (eligibilityDone(world, id, season, seasons, clock)) out.push(id);
  }
  return out;
}

function endEligibility(c: Cycle, level: Level): void {
  const seasons = c.b.rule(level, RULE_KEY.seasonsOfCompetition);
  const clock = c.b.rule(level, RULE_KEY.clockYears);
  if (seasons === undefined) return;
  const pool = c.world.pools.get(POOL.proEntry) ?? [];
  for (const teamId of teamsAt(c, level)) {
    const keep: number[] = [];
    for (const id of c.world.rosters.get(teamId) ?? []) {
      const e = c.world.people.get(id)?.playing?.eligibility.college;
      if (!eligibilityDone(c.world, id, c.season, seasons, clock)) { keep.push(id); continue; }
      pool.push(id);
      c.ctx.emit({ type: ELIGIBILITY_ENDED, date: c.world.date, subjects: [pid(id)], payload: { seasons: e!.seasonsOfCompetitionUsed }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(teamId) });
      bump(c, 'eligibility_ended');
    }
    c.world.rosters.set(teamId, keep);
  }
  c.world.pools.set(POOL.proEntry, pool);
}

/** D8.4.1 path 2 for rostered pro players and free agents. */
function retirements(c: Cycle, teamIds: readonly number[]): void {
  const n = development.devNumbers();
  const tryRetire = (id: number): boolean => {
    const p = c.world.people.get(id);
    if (!p?.playing || !available(c.world, id)) return false;
    const age = ageIn(p, c.season);
    const chance = development.retirementChance(n, {
      family: development.familyOf(p.playing.position), ageYears: age,
      // Not known off-screen yet: health (D11) and depth chart (M2) steps are unbound. Their multipliers stay at 1.
      majorInjuryLastYear: false, lostStartingJob: false, contenderWantsHim: false, facets: p.traitBlock.facets,
    });
    if (!stream(c.world.seed, STREAM_MOVES, ['retire', id, c.season]).chance(chance)) return false;
    leaveFootball(c, id);
    c.ctx.emit({ type: PLAYER_RETIRED, date: c.world.date, subjects: [pid(id)], payload: { age }, witnesses: { kind: 'public' }, tier: 3 });
    bump(c, 'retired');
    return true;
  };
  for (const teamId of teamIds) c.world.rosters.set(teamId, (c.world.rosters.get(teamId) ?? []).filter((id) => !tryRetire(id)));
  for (const k of freeAgentPools(c.world)) c.world.pools.set(k, (c.world.pools.get(k) ?? []).filter((id) => !tryRetire(id)));
}

/** Free agents of every cycle, still available. */
function freeAgents(c: Cycle): number[] { return freeAgentPreview(c.world); }

function dropFromPools(world: LiveWorld, id: number): void {
  for (const k of freeAgentPools(world)) world.pools.set(k, (world.pools.get(k) ?? []).filter((x) => x !== id));
}

/** Round-robin signings: each team in order signs its best candidate until it reaches `upTo` or the list is empty. */
function fill(c: Cycle, order: readonly number[], candidates: number[], upTo: (teamId: number) => number, kind: string, onSign?: (id: number) => void): number[] {
  const left = [...candidates];
  // A team that takes nobody is done for this round of signings (K7.4.2: he signs only players worth more than replacement).
  const done = new Set<number>();
  let moved = true;
  while (moved && left.length > 0) {
    moved = false;
    for (const teamId of order) {
      if ((c.world.rosters.get(teamId) ?? []).length >= upTo(teamId) || left.length === 0) continue;
      if (done.has(teamId)) continue;
      const id = best(c, teamId, left, { kind: kind as Phase['kind'] });
      if (id === null) { done.add(teamId); continue; }
      left.splice(left.indexOf(id), 1);
      onSign?.(id);
      sign(c, teamId, id, kind);
      moved = true;
    }
  }
  return left;
}

/** M6 cutdown: keep each position's mix count by grade, then the best of the rest to the limit. Returns the players cut. */
function cutdown(c: Cycle, teamId: number): number[] {
  const base = specOf(c.b, c.world, teamId);
  const targets0 = positionTargets(base);
  // C8.1.1, C8.2.1: players the user's club tagged, tendered, re-signed or agreed with in the window stay; only
  // he cuts them (the user cutdown orders). The rest of the roster is cut to the places left.
  const u = c.b.policy?.userBoards?.(c.world);
  const held = new Set(u && u.teamId === teamId ? [...(u.keep ?? []), ...(u.agreements ?? [])].map((k) => k.personId) : []);
  // The cut counts the active list (C5.1.1): practice squad and reserve players are not on it (RL-01).
  const all = activeRoster(c.world, teamId);
  const protectedIds = all.filter((id) => held.has(id));
  const spec = { ...base, rosterLimit: Math.max(0, base.rosterLimit - protectedIds.length) };
  const targets: Record<string, number> = { ...targets0 };
  for (const id of protectedIds) { const pos = c.world.people.get(id)?.playing?.position ?? ''; if ((targets[pos] ?? 0) > 0) targets[pos] = targets[pos]! - 1; }
  const ids = all.filter((id) => !held.has(id)).sort((x, y) => c.grades.grade(teamId, y) - c.grades.grade(teamId, x) || x - y);
  if (ids.length <= spec.rosterLimit) return [];
  const chosen = c.b.policy?.cutdown?.(c, teamId, ids, spec.rosterLimit, targets) ?? null;
  const cut: number[] = [];
  if (chosen !== null && chosen.length <= spec.rosterLimit && chosen.every((id) => ids.includes(id))) {
    const keep = new Set(chosen);
    for (const id of ids) if (!keep.has(id)) { release(c, teamId, id); cut.push(id); }
    return cut;
  }
  const kept = new Set<number>();
  const have: Record<string, number> = {};
  for (const id of ids) {
    const pos = c.world.people.get(id)?.playing?.position ?? '';
    if ((have[pos] ?? 0) < (targets[pos] ?? 0)) { kept.add(id); have[pos] = (have[pos] ?? 0) + 1; }
  }
  for (const id of ids) { if (kept.size >= spec.rosterLimit) break; kept.add(id); }
  for (const id of ids) if (!kept.has(id)) { release(c, teamId, id); cut.push(id); }
  return cut;
}

/**
 * After the cutdown (M6, C8.3.2): the players just cut are free at once, and clubs in the waiver order (worst
 * record first, C5.5.1) sign one who beats a player they kept, releasing that player (K7.3.1 rule 3). Each
 * pass gives every club one chance; a club that passes is done. A player released here joins next year's market.
 * No count limits it (TO-31): the street signing must beat the kept player by the claim margin after dead money,
 * at the market price within the cap, the same K7.3.1 test a waiver claim meets.
 */
function streetMarket(c: Cycle, order: readonly number[], cutBy: ReadonlyMap<number, number>): void {
  const hook = c.b.policy?.streetSign;
  if (!hook) return;
  let left = [...cutBy.keys()].filter((id) => available(c.world, id));
  const done = new Set<number>();
  let moved = true;
  while (moved && left.length > 0) {
    moved = false;
    for (const teamId of order) {
      if (done.has(teamId) || left.length === 0) continue;
      // A club does not sign back a player it has just cut: his old contract would carry on as if never cut.
      const open = left.filter((id) => cutBy.get(id) !== teamId);
      if (open.length === 0) { done.add(teamId); continue; }
      const r = hook(c, teamId, open);
      if (r === null || !open.includes(r.sign) || !(c.world.rosters.get(teamId) ?? []).includes(r.drop)) { done.add(teamId); continue; }
      left = left.filter((x) => x !== r.sign);
      dropFromPools(c.world, r.sign);
      release(c, teamId, r.drop);
      sign(c, teamId, r.sign, 'free_agent');
      bump(c, 'street_signed');
      moved = true;
    }
  }
}

/** K7.7.1 early contact, in signing order: each team the policy says reached a free agent early signs him now. */
function earlyContacts(c: Cycle, order: readonly number[], upTo: number): void {
  userEarlyContacts(c, order);
  const hook = c.b.policy?.earlyContact;
  if (!hook) return;
  order.forEach((teamId, slot) => {
    if ((c.world.rosters.get(teamId) ?? []).length >= upTo) return;
    const pool = freeAgents(c);
    const id = hook(c, teamId, pool, slot);
    if (id === null || !pool.includes(id)) return;
    dropFromPools(c.world, id);
    sign(c, teamId, id, 'free_agent');
    bump(c, 'early_contact');
  });
}

/**
 * TM-01 (C11.6.2, L8.2.5, FM-05): the user's club reached other clubs' players before the window. Each contact is
 * the user's own act, committed (never decided) into the same pipeline the AI clubs' acts go through, so its
 * detection and penalty follow the league's ladder. The gain is the K7.2.2 wins of no head start (0): the act
 * itself, not its effect, is what the league punishes.
 */
function userEarlyContacts(c: Cycle, order: readonly number[]): void {
  const u = c.b.policy?.userBoards?.(c.world);
  const userId = c.world.userPersonId;
  if (!u?.earlyContacts?.length || userId === null || !order.includes(u.teamId) || !c.world.people.get(userId)) return;
  const level = levelOfTeam(c.world, u.teamId);
  const team = c.world.teams.find((x) => x.id === u.teamId)!;
  const rules = complianceRules(`world:${level}`, c.season, level, (k) => c.b.rule(level, k));
  const role: compliance.PartyRef['role'] = holderOf(c.world, u.teamId, GENERAL_MANAGER) === userId ? 'general_manager' : holderOf(c.world, u.teamId, HEAD_COACH) === userId ? 'head_coach' : 'club_staff';
  let state = complianceOf(c.world);
  for (const personId of [...new Set(u.earlyContacts)].sort((a, b) => a - b)) {
    if (!c.world.people.get(personId)) continue;
    const act = gm.actFor({ kind: 'early_contact_player', gainWins: 0, actor: partyOf(c.world, userId, role, u.teamId), orderedBy: null, knew: [userId, personId], date: c.world.date, competitionId: team.competitionId, tier: c.ctx.tierOfTeam(u.teamId), source: 'user' });
    const r = compliance.commitAct(state, act, rules, sinkFor(c.ctx));
    state = r.state;
    if (r.ok) bump(c, 'user_early_contact');
  }
  setCompliance(c.world, state);
}

/** C7: this year's draft over the pro entry pool, in the C7.2.1 selection order from last season's records. */
/** Worst record first for every choice (C7.2.1, and the waiver order C5 uses), ties by id. */
/**
 * OS-01 to OS-03, C8.1.1 rule 4, CBA Art. 9 s.3: other AI clubs may sign an offer sheet with a tendered restricted
 * player; his club matches (he stays at the offer's terms) or lets him go and takes the tender's pick from the new
 * club's draft this year. The user's tendered players get their sheets ahead of the market (`offerSheetPreview`)
 * and his answers settle here (`userOfferSheets`).
 */
function offerSheets(c: Cycle, bidders: readonly number[], tendered: readonly TenderedRfa[]): void {
  const policy = c.b.policy;
  if (!policy?.offerSheet || tendered.length === 0) return;
  const owners: Record<string, number> = { ...tradedPicksOf(c.world).owners };
  let moved = false;
  for (const rfa of tendered) {
    const bid: OfferSheetBid | null = policy.offerSheet(c, rfa, bidders);
    if (!bid || !holdsPick(owners, c.season, rfa, bid)) continue;
    moved = settleSheet(c, rfa, bid, policy.matchOffer?.(c, rfa.priorClubId, rfa.personId, bid) ?? true, owners) || moved;
  }
  if (moved) setOwners(c, owners);
}

/** Art. 9 s.3(c): the new club must hold its own pick (or a better one) in the compensation round. */
function holdsPick(owners: Readonly<Record<string, number>>, season: number, rfa: TenderedRfa, bid: OfferSheetBid): boolean {
  const pickId = rfa.compRound === null ? null : `${season}-r${rfa.compRound}-c${bid.newClubId}`;
  return pickId === null || (owners[pickId] ?? bid.newClubId) === bid.newClubId;
}

/** One sheet, matched or not. Returns whether a pick changed hands. */
function settleSheet(c: Cycle, rfa: TenderedRfa, bid: OfferSheetBid, matched: boolean, owners: Record<string, number>): boolean {
  bump(c, 'offer_sheet');
  const tier = c.ctx.tierOfTeam(rfa.priorClubId);
  if (matched) {
    c.ctx.emit({ type: PLAYER_TERMS, date: c.world.date, subjects: [pid(rfa.personId)], payload: { kind: 'offer_sheet_matched', team: rfa.priorClubId, ...termsPayload(bid) }, witnesses: { kind: 'public' }, tier });
    bump(c, 'offer_sheet_matched');
    return false;
  }
  c.world.rosters.set(rfa.priorClubId, (c.world.rosters.get(rfa.priorClubId) ?? []).filter((x) => x !== rfa.personId));
  sign(c, bid.newClubId, rfa.personId, 'offer_sheet');
  c.ctx.emit({ type: PLAYER_TERMS, date: c.world.date, subjects: [pid(rfa.personId)], payload: { kind: 'offer_sheet', team: bid.newClubId, ...termsPayload(bid) }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(bid.newClubId) });
  bump(c, 'offer_sheet_left');
  const pickId = rfa.compRound === null ? null : `${c.season}-r${rfa.compRound}-c${bid.newClubId}`;
  if (pickId === null) return false;
  owners[pickId] = rfa.priorClubId;
  return true;
}

function setOwners(c: Cycle, owners: Readonly<Record<string, number>>): void {
  c.world.systemState.set(TRADED_PICKS_KEY, { owners: Object.fromEntries(Object.entries(owners).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) });
}

/**
 * OS-03, Art. 9 s.3: the sheets AI clubs signed with the user's tendered players, shown on his free agent screen,
 * settle as he answered: matched, he stays at the sheet's terms; not matched, he joins the new club and the user's
 * club takes the tender's pick. Only a sheet still on a player the user kept at a restricted tender counts.
 */
function userOfferSheets(c: Cycle, teamId: number, kept: ReadonlySet<number>, sheets: readonly UserOfferSheet[]): void {
  const owners: Record<string, number> = { ...tradedPicksOf(c.world).owners };
  let moved = false;
  const roster = new Set(c.world.rosters.get(teamId) ?? []);
  for (const s of [...sheets].sort((a, b) => a.personId - b.personId)) {
    if (s.priorClubId !== teamId || !kept.has(s.personId) || !roster.has(s.personId) || !holdsPick(owners, c.season, s, s.bid)) continue;
    moved = settleSheet(c, s, s.bid, s.matched, owners) || moved;
  }
  if (moved) setOwners(c, owners);
}

/**
 * OS-03, C8.1.1 rule 4, Art. 9 s.3: the offer sheets other clubs would sign with the user's tendered restricted
 * players, read before the market opens so the free agent screen can ask him to match. Read only: the world is not
 * changed and nothing is logged. The other clubs bid as their general managers do on AI clubs' players.
 */
export function offerSheetPreview(world: LiveWorld, b: TurnoverBinding, teamId: number, tendered: readonly TenderedRfa[]): (TenderedRfa & { readonly bid: OfferSheetBid })[] {
  const policy = b.policy;
  if (!policy?.offerSheet || tendered.length === 0) return [];
  const readOnly = (): never => { throw new Error('offer sheet preview is read only'); };
  const ctx: StepContext = {
    world, step: 'moves', source: 'sim',
    tierOfTeam: (id) => world.tiers.get(id) ?? 3,
    open: (name, scope = []) => stream(world.seed, name, ['moves', world.date.seasonYear, world.week, ...scope]),
    emit: readOnly, markOutOfFootball: readOnly,
  };
  const c: Cycle = { ctx, world, b, season: world.date.seasonYear, grades: gradeContext(world, rosteredSet(world)), counts: {}, draftedRound: new Map(), rosterCounts: new WeakMap() };
  const level = levelOfTeam(world, teamId);
  const bidders = world.teams.map((t) => t.id).filter((id) => id !== teamId && levelOfTeam(world, id) === level).sort((x, y) => x - y);
  const owners = tradedPicksOf(world).owners;
  const out: (TenderedRfa & { bid: OfferSheetBid })[] = [];
  for (const rfa of [...tendered].sort((x, y) => x.personId - y.personId)) {
    if (rfa.priorClubId !== teamId) continue;
    const bid = policy.offerSheet(c, rfa, bidders);
    if (bid && holdsPick(owners, c.season, rfa, bid)) out.push({ ...rfa, bid });
  }
  return out;
}

function choiceOrder(teams: readonly number[], shares: ReadonlyMap<number, number>): number[] {
  return [...teams].sort((x, y) => shares.get(x)! - shares.get(y)! || x - y);
}

/** The C7.2.1 ledger and selection order of this year's draft at a level, from last season's records. */
function draftOrder(world: LiveWorld, b: TurnoverBinding, level: Level, season: number, order: readonly number[], shares: ReadonlyMap<number, number>) {
  const rules = ruleSetOf(b, level, season);
  const champion = Object.values(world.seasons.at(-1)?.champions ?? {});
  const slots = order.map((teamId, i) => ({ pick: i + 1, teamId, tier: champion.includes(teamId) ? 1 : 0 }))
    .sort((x, y) => x.tier - y.tier || shares.get(x.teamId)! - shares.get(y.teamId)! || x.pick - y.pick)
    .map((s, i) => ({ ...s, pick: i + 1 }));
  // C7.2.1 rule 5: picks the league took for discipline (L8.2.5 orders) are gone from this draft. The ledger runs
  // to the C7.2.1 horizon so trades may move future picks (DT-04).
  const created = applyForfeits(world, draft.createLedger(season, order, rules));
  // C7.2.3: picks traded in earlier drafts (world record, DT-05) and picks the user's club traded in the draft
  // room (this year's or a later year's) belong to their new owner.
  const owners = { ...tradedPicksOf(world).owners, ...(b.policy?.userBoards?.(world)?.pickOwners ?? {}) };
  const ledger = Object.keys(owners).length === 0 ? created
    : { ...created, picks: created.picks.map((p) => (owners[p.id] !== undefined && order.includes(owners[p.id]!) ? { ...p, ownerClubId: owners[p.id]! } : p)) };
  const selections = draft.selectionOrder(slots, shares as Map<number, number>, ledger, rules);
  return { rules, ledger, selections };
}

/** This year's draft as the `moves` step will run it, read without changing the world (the draft room before the draft). */
export interface DraftPreview {
  readonly season: number;
  readonly rules: RuleSet;
  readonly ledger: draft.PickLedger;
  readonly selections: readonly draft.Selection[];
  /** The entry pool still available, in pool order. */
  readonly pool: readonly number[];
}

/**
 * The draft the next `moves` pass runs at a pro level: the same order, ledger and pool `runDraft` will use. Null
 * when the level holds no draft or the moves step will not run (outside week 0 of a season after the first).
 */
export function draftPreview(world: LiveWorld, b: TurnoverBinding, level: Level): DraftPreview | null {
  if (world.week !== 0 || world.seasons.length === 0 || campStage(world) !== null) return null;
  if ((b.rule(level, RULE_KEY.draftRounds) ?? 0) <= 0) return null;
  const teams = teamsOfLevel(world, level);
  if (teams.length === 0) return null;
  const season = world.date.seasonYear;
  const shares = winShares(world, teams);
  const { rules, ledger, selections } = draftOrder(world, b, level, season, choiceOrder(teams, shares), shares);
  // The step first moves college players whose eligibility ended into the pool (X11.1.1), then drafts from it.
  const pool = [...(world.pools.get(POOL.proEntry) ?? []), ...eligibilityEnding(world, b, season)].filter((id) => available(world, id));
  return { season, rules, ledger, selections, pool };
}

/** The free agents the next `moves` pass offers, oldest pool first (C8). */
export function freeAgentPreview(world: LiveWorld): number[] {
  return freeAgentPools(world).flatMap((k) => world.pools.get(k) ?? []).filter((id) => available(world, id));
}

/**
 * The pending free agents of the coming moves pass (C8.1.1): pro players still on a club's roster whose contract's
 * last league year is before the world's league year. Their club decides on each at the start of the pass
 * (`letWalk`, K7.4.1 rule 3); the ones it does not keep join the market. Empty in a world without contracts,
 * where nobody's contract runs out.
 */
export function pendingFreeAgents(world: LiveWorld, b: TurnoverBinding): { readonly personId: number; readonly teamId: number }[] {
  const season = world.date.seasonYear;
  const out: { personId: number; teamId: number }[] = [];
  for (const c of contractsOf(world).active) {
    // A league with a seasons-of-competition limit (college) has no free agency (P1.3.3: the rule key, not the level).
    if (lastYear(c) >= season || b.rule(levelOfTeam(world, c.teamId), 'eligibility.seasons_of_competition') !== undefined) continue;
    if (!(world.rosters.get(c.teamId) ?? []).includes(c.personId) || !available(world, c.personId)) continue;
    out.push({ personId: c.personId, teamId: c.teamId });
  }
  return out.sort((a, b) => a.personId - b.personId);
}

function runDraft(c: Cycle, level: Level, order: readonly number[], shares: Map<number, number>): number[] {
  const { rules, ledger: ledger0, selections } = draftOrder(c.world, c.b, level, c.season, order, shares);
  const pool = take(c.world, POOL.proEntry).filter((id) => available(c.world, id));
  const drafted: number[] = [];
  const draftedSet = new Set<number>();
  const rounds = rules.num(RULE_KEY.draftRounds);
  // C7.3.1: a draft the user's club ran live in the draft room is this level's draft, slot by slot. A slot it
  // does not cover, or a player no longer free, falls back to the club's own choice.
  const u = c.b.policy?.userBoards?.(c.world);
  const live = u?.draftResult && order.includes(u.teamId) ? new Map(u.draftResult.map((d) => [d.overall, d])) : null;
  const inPool = new Set(pool);
  // DT-01: without a live room at this level, AI clubs trade picks among themselves before each pick (the room
  // already ran its own trades, recorded in pickOwners). The user's club trades only in the room.
  let ledger = ledger0;
  const trades = live ? null : tradeBoard(c, level, selections, rules, pool, u && order.includes(u.teamId) ? u.teamId : null);
  for (let i = 0; i < selections.length; i++) {
    const s = selections[i]!;
    if (trades) {
      const t = aiTradeUp(trades, { ledger, at: i, used: (k) => k < i, taken: draftedSet }, `w${c.season}-${level}-${i}`);
      const r = t ? draft.tradePicks(ledger, t) : null;
      if (t && r?.ok) {
        ledger = r.ledger;
        bump(c, 'draft_trade');
        const future = t.firstGives.filter((id) => (draft.pickById(ledger, id)?.year ?? c.season) > c.season).length;
        c.ctx.emit({ type: DRAFT_PICK_TRADED, date: c.world.date, payload: { team: t.clubs[0], withTeam: t.clubs[1], overall: s.overall, round: s.round, picks: t.firstGives.length, futurePicks: future, gave: t.firstGives.join(',') }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(t.clubs[0]) });
      }
    }
    const fixed = live?.get(s.overall);
    const clubId = fixed && order.includes(fixed.clubId) ? fixed.clubId : draft.pickById(ledger, s.pickId)?.ownerClubId ?? s.ownerClubId;
    const id = fixed && inPool.has(fixed.personId) && !draftedSet.has(fixed.personId) ? fixed.personId
      : best(c, clubId, pool.filter((x) => !draftedSet.has(x)), { kind: 'draft', round: s.round, rounds });
    if (id === null) break;
    drafted.push(id);
    draftedSet.add(id);
    c.draftedRound.set(id, s.round);
    c.world.rosters.set(clubId, [...(c.world.rosters.get(clubId) ?? []), id]);
    c.ctx.emit({ type: PLAYER_DRAFTED, date: c.world.date, subjects: [pid(id)], payload: { round: s.round, overall: s.overall, team: clubId }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(clubId) });
    bump(c, 'drafted');
  }
  recordFuturePicks(c.world, c.season, ledger);
  const und = cohorts.formUndraftedPool(pool, drafted, c.season, c.world.date, c.ctx.source);
  c.ctx.emit({ type: und.emit.type, date: und.emit.date, payload: und.emit.payload, witnesses: und.emit.witnesses, tier: und.emit.tier });
  return und.ids;
}

/** DT-01: the fixed boards the AI trade rule reads for one draft (each club's grade order, the public order, the chart). */
function tradeBoard(c: Cycle, level: Level, order: readonly draft.Selection[], rules: RuleSet, pool: readonly number[], userTeam: number | null): DraftTradeBoard {
  const g = c.grades;
  const boards = new Map<number, number[]>();
  const consensus = [...pool].sort((a, b) => g.publicGrade(b) - g.publicGrade(a) || a - b);
  return {
    rules, order, consensus,
    chart: poolChart(consensus.map((id) => g.publicGrade(id)), order.length, param('draftTrade.chartFloorValue')),
    gradeOf: (club, id) => g.grade(club, id),
    boardOf: (club) => {
      let x = boards.get(club);
      if (!x) { x = [...pool].sort((a, b) => g.grade(club, b) - g.grade(club, a) || a - b); boards.set(club, x); }
      return x;
    },
    exclude: new Set(userTeam === null ? [] : [userTeam]),
  };
}

/** One pro league's offseason. */
function proOffseason(c: Cycle, level: Level): void {
  const teams = teamsAt(c, level);
  if (teams.length === 0) return;
  const shares = winShares(c.world, teams);
  const order = choiceOrder(teams, shares);
  retirements(c, teams);
  // TO-30, K7.4.1 rule 3: each club decides on its players whose contracts ran out before the market opens; the
  // ones it will not pay go to free agency with everyone else.
  for (const teamId of order) {
    const roster = new Set(c.world.rosters.get(teamId) ?? []);
    for (const id of c.b.policy?.letWalk?.(c, teamId) ?? []) if (roster.has(id)) release(c, teamId, id, 'contract_expired');
  }
  const u0 = c.b.policy?.userBoards?.(c.world);
  // AK-01, C8.1.1, Art. 8 to 10: AI clubs tag and tender expiring players they keep; the contracts step opens
  // those contracts at the tag or tender salary (one year).
  const tendered: TenderedRfa[] = [];
  for (const teamId of order) {
    if (u0 && u0.teamId === teamId) continue;
    const roster = new Set(c.world.rosters.get(teamId) ?? []);
    for (const k of c.b.policy?.keepTerms?.(c, teamId) ?? []) {
      if (!roster.has(k.personId)) continue;
      c.ctx.emit({ type: PLAYER_TERMS, date: c.world.date, subjects: [pid(k.personId)], payload: { kind: k.how, team: teamId, ...termsPayload(k) }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(teamId) });
      bump(c, `ai_${k.how}`);
      if (k.how === 'rfa_tender') tendered.push({ personId: k.personId, priorClubId: teamId, tenderCents: k.apyCents, compRound: k.compRound ?? null });
    }
  }
  offerSheets(c, order.filter((t) => !(u0 && u0.teamId === t)), tendered);
  // C8.1.1, Art. 10: the user's club kept these expiring players at the terms it set (tag, tender, new deal); the
  // contracts step opens their new contracts at those terms.
  const u = c.b.policy?.userBoards?.(c.world);
  if (u && teams.includes(u.teamId)) {
    const roster = new Set(c.world.rosters.get(u.teamId) ?? []);
    for (const k of u.keep ?? []) {
      if (!roster.has(k.personId)) continue;
      c.ctx.emit({ type: PLAYER_TERMS, date: c.world.date, subjects: [pid(k.personId)], payload: { kind: k.how, team: u.teamId, ...termsPayload(k) }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(u.teamId) });
      bump(c, `kept_${k.how}`);
    }
    if (u.offerSheets?.length) userOfferSheets(c, u.teamId, new Set((u.keep ?? []).filter((k) => k.how === 'rfa_tender').map((k) => k.personId)), u.offerSheets);
  }
  const rounds = c.b.rule(level, RULE_KEY.draftRounds) ?? 0;
  const offseason = c.b.rule(level, RULE_KEY.offseasonLimit) ?? specOf(c.b, c.world, teams[0]!).rosterLimit;
  // C8.2.1: agreements the user's club reached in the negotiating window post when the market opens, ahead of
  // every other signing (window.postAgreement already settled backouts and cap room before they got here).
  if (u && teams.includes(u.teamId)) {
    const open = new Set(freeAgents(c));
    for (const a of u.agreements ?? []) {
      if (!open.has(a.personId) || (c.world.rosters.get(u.teamId) ?? []).length >= offseason - rounds) continue;
      dropFromPools(c.world, a.personId);
      sign(c, u.teamId, a.personId, 'free_agent');
      c.ctx.emit({ type: PLAYER_TERMS, date: c.world.date, subjects: [pid(a.personId)], payload: { kind: 'free_agent', team: u.teamId, ...termsPayload(a) }, witnesses: { kind: 'public' }, tier: c.ctx.tierOfTeam(u.teamId) });
      bump(c, 'window_agreement');
    }
  }
  // K7.7.1: a general manager may reach a free agent before the market opens (C11.6.2 tampering) and sign him
  // ahead of the order. The act, its detection and its penalty are the L8.2.5 pipeline's.
  earlyContacts(c, order, offseason - rounds);
  // C8 free agency before the draft, leaving room for the year's picks.
  fill(c, order, freeAgents(c), () => offseason - rounds, 'free_agent', (id) => dropFromPools(c.world, id));
  const undrafted = rounds > 0 ? runDraft(c, level, order, shares) : take(c.world, POOL.proEntry);
  const unsigned = fill(c, order, undrafted.filter((id) => available(c.world, id)), () => offseason, 'undrafted');
  for (const id of unsigned) addFreeAgent(c.world, c.season, id);
  // The camp stop (loop/preseason.ts): with a camp to come, clubs carry up to the offseason limit through camp and
  // the preseason, and the camp pass cuts them (rosterCampStep). Without one, the cut follows here as before.
  if (campStage(c.world) === 'offseason') return;
  proCut(c, order);
}

/** M6.4 the cut to the roster limit, the street market after it (C8.3.2), and long-unsigned free agents leaving. */
function proCut(c: Cycle, order: readonly number[]): void {
  const cutBy = new Map(order.flatMap((teamId) => cutdown(c, teamId).map((id) => [id, teamId] as const)));
  streetMarket(c, order, cutBy);
  // X12.1.2: a free agent unsigned for the set number of cycles leaves football.
  const cycles = loopParam('career.jobCyclesBeforeLeaving');
  for (const k of freeAgentPools(c.world)) {
    const since = Number(k.slice(FREE_AGENT_PREFIX.length));
    if (c.season - since + 1 < cycles) continue;
    for (const id of c.world.pools.get(k) ?? []) {
      if (!available(c.world, id)) continue;
      leaveFootball(c, id);
      c.ctx.emit({ type: LEFT_UNSIGNED, date: c.world.date, subjects: [pid(id)], payload: { cycles }, witnesses: { kind: 'none' }, tier: 3 });
      bump(c, 'left_unsigned');
    }
    c.world.pools.delete(k);
  }
}

/** One college league's signings (T4): recruits at enrolment age, then walk-ons, to the roster limit. */
function collegeSignings(c: Cycle, level: Level): void {
  const teams = teamsAt(c, level);
  if (teams.length === 0) return;
  // No recruiting board is bound yet (front-office gm.college, K7.5): programs choose in an order drawn each year.
  const s = stream(c.world.seed, STREAM_MOVES, ['college_order', level, c.season]);
  const order = [...teams];
  for (let i = order.length - 1; i > 0; i--) { const j = s.int(0, i); [order[i], order[j]] = [order[j]!, order[i]!]; }
  const enrol = genParam('age.collegeFirstYear');
  const limit = (teamId: number) => specOf(c.b, c.world, teamId).rosterLimit;
  for (const [pool, kind] of [[POOL.recruits, 'recruit'], [POOL.walkOns, 'walk_on']] as const) {
    const ids = c.world.pools.get(pool) ?? [];
    const ready = ids.filter((id) => available(c.world, id) && ageIn(c.world.people.get(id)!, c.season) >= enrol);
    const offered = kind === 'recruit' ? recruitByOffers(c, order, ready, limit) : ready;
    const left = new Set(fill(c, order, offered, limit, kind));
    // Recruits not signed at enrolment age play somewhere the world does not hold: they leave its football.
    for (const id of left) leaveFootball(c, id);
    bump(c, `unsigned_${kind}`, left.size);
    const readySet = new Set(ready);
    c.world.pools.set(pool, ids.filter((id) => !readySet.has(id) && available(c.world, id)));
  }
}

/**
 * K7.5.1 offers, then the recruit's choice (TO-08): each program offers down its own board; recruits, best
 * public grade first, take the offer from the program they rank highest (prestige plus their own noise) that
 * still has a place. Returns the recruits nobody signed, for the default fill. Without the policy hook every
 * ready recruit goes to the default fill.
 */
function recruitByOffers(c: Cycle, order: readonly number[], ready0: readonly number[], limit: (teamId: number) => number): number[] {
  const ready = signLetters(c, order, ready0, limit);
  const offersOf = c.b.policy?.recruitOffers;
  if (!offersOf) return [...ready];
  const offers = new Map<number, number[]>();
  const prestige = new Map(c.world.teams.map((t) => [t.id, t.prestige]));
  const byGrade = [...ready].sort((x, y) => c.grades.publicGrade(y) - c.grades.publicGrade(x) || x - y);
  const lists = shortlists(c, order, byGrade, limit, prestige);
  for (const teamId of order) {
    const open = limit(teamId) - (c.world.rosters.get(teamId) ?? []).length;
    if (open <= 0) continue;
    for (const id of offersOf(c, teamId, lists.get(teamId) ?? [], open) ?? []) { const a = offers.get(id); if (a) a.push(teamId); else offers.set(id, [teamId]); }
  }
  const left: number[] = [];
  for (const id of byGrade) {
    const s = stream(c.world.seed, STREAM_MOVES, ['recruit_choice', id, c.season]);
    const open = (offers.get(id) ?? []).filter((t) => (c.world.rosters.get(t) ?? []).length < limit(t)).sort((x, y) => x - y);
    let top: number | null = null, topPull = -Infinity;
    for (const t of open) {
      const pull = (prestige.get(t) ?? 0) + s.normal() * param('recruit.prestigeNoiseSd');
      if (pull > topPull) { top = t; topPull = pull; }
    }
    if (top === null) { left.push(id); continue; }
    sign(c, top, id, 'recruit');
  }
  return left;
}

/**
 * Each program's shortlist of the late market (ruling 2026-11-26, T4.3.1): the recruits a staff grades,
 * not the whole pool. A program aims at the recruits it can land: programs are taken by prestige, each
 * expects its signings to come after the places of the programs above it, and its list is the window of
 * the public order around that point, about its offers times `college.shortlistPerOffer` names long.
 */
function shortlists(c: Cycle, order: readonly number[], byGrade: readonly number[], limit: (teamId: number) => number, prestige: ReadonlyMap<number, number>): Map<number, readonly number[]> {
  const out = new Map<number, readonly number[]>();
  const ranked = [...order].sort((x, y) => (prestige.get(y) ?? 0) - (prestige.get(x) ?? 0) || x - y);
  let slot = 0;
  for (const teamId of ranked) {
    const open = limit(teamId) - (c.world.rosters.get(teamId) ?? []).length;
    if (open <= 0) continue;
    const size = Math.ceil(open * param('college.offersPerSignee') * param('college.shortlistPerOffer'));
    const start = Math.max(0, Math.min(slot - Math.floor(size / 2), byGrade.length - size));
    out.set(teamId, byGrade.slice(start, start + size));
    slot += open;
  }
  return out;
}

/** T4.5.2 letters from the recruiting system (`recruitSignings`): each signs with his school while it has a place. Returns the rest. */
function signLetters(c: Cycle, order: readonly number[], ready: readonly number[], limit: (teamId: number) => number): number[] {
  const letters = c.b.policy?.recruitSignings?.(c);
  if (!letters || letters.size === 0) return [...ready];
  const here = new Set(order);
  const left: number[] = [];
  for (const id of [...ready].sort((x, y) => x - y)) {
    const t = letters.get(id);
    if (t === undefined || !here.has(t) || (c.world.rosters.get(t) ?? []).length >= limit(t)) { left.push(id); continue; }
    sign(c, t, id, 'recruit');
    bump(c, 'recruit_letters');
  }
  return left;
}

export function rosterMovesStep(b: TurnoverBinding): StepHandler {
  return (ctx) => {
    const { world } = ctx;
    // Camp open: the offseason has run this season (a pass run by hand at week 0 must not run it twice).
    if (world.week !== 0 || world.seasons.length === 0 || campStage(world) === 'camp') return { offseason: false };
    const c: Cycle = { ctx, world, b, season: world.date.seasonYear, grades: gradeContext(world, rosteredSet(world), { prospects: draftPool(world, b), circuitTeams: draftingClubs(world, b) }), counts: {}, draftedRound: new Map(), rosterCounts: new WeakMap() };
    const levels = Object.keys(b.content.levels).sort() as Level[];
    for (const level of levels) endEligibility(c, level);
    for (const level of levels) if (b.rule(level, RULE_KEY.seasonsOfCompetition) === undefined) proOffseason(c, level);
    for (const level of levels) if (b.rule(level, RULE_KEY.seasonsOfCompetition) !== undefined) collegeSignings(c, level);
    // The camp pass reads the year's draft rounds (the cut's rookie costs, TO-19).
    if (campStage(world) === 'offseason') setPreseason(world, { drafted: [...c.draftedRound].sort((x, y) => x[0] - y[0]) });
    return { offseason: true, ...c.counts };
  };
}

/** The pro clubs of a level in the offseason's choice order (worst record first). */
function proOrder(c: Cycle, level: Level): number[] {
  const teams = teamsAt(c, level);
  return teams.length === 0 ? [] : choiceOrder(teams, winShares(c.world, teams));
}

/**
 * The camp pass (loop/preseason.ts, M6.4): every pro club, camp over, cuts to the roster limit at the deadline;
 * the street market follows. Bind it as the world's `camp` step inside the contracts step, so the league year's
 * contracts open after the cut as before: `contractsStep(cb, rosterCampStep(tb))`.
 */
export function rosterCampStep(b: TurnoverBinding): StepHandler {
  return (ctx) => {
    const { world } = ctx;
    if (campStage(world) !== 'camp') return { cut: false };
    const drafted = new Map(preseasonOf(world)?.drafted ?? []);
    const c: Cycle = { ctx, world, b, season: world.date.seasonYear, grades: gradeContext(world, rosteredSet(world)), counts: {}, draftedRound: drafted, rosterCounts: new WeakMap() };
    const levels = Object.keys(b.content.levels).sort() as Level[];
    for (const level of levels) if (b.rule(level, RULE_KEY.seasonsOfCompetition) === undefined) proCut(c, proOrder(c, level));
    return { cut: true, ...c.counts };
  };
}
