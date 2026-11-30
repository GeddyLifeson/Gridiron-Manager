// What the turnover steps need from the composition root, and the shared readers over the live world.
import { development } from '@gm/league';
import { scouting } from '@gm/people';
import { stream } from '@gm/engine-core';
import type { AttributeId, PersonRecord, PlayingBlock } from '@gm/schema';
import type { LevelSpec, WorldContent } from '../generation/content.ts';
import { scaleMix } from '../generation/founding.ts';
import type { LiveWorld, StepContext } from '../loop/types.ts';
import { param } from './params.ts';
import { circuitCalendar, clubCircuitLooks, userClub, type CircuitCalendar } from './circuit.ts';
import type { WorkRecordPort } from './staff-review.ts';
import { aiInterview, clubVisits, mentalPart, partUpdate, schoolsOf, type ClubVisits, type InterviewLook } from './visits.ts';

const DEV = development.devNumbers();

export type Level = keyof WorldContent['levels'];
/** A league rule value by key (rules-data: the league rules file, then the rule set). Undefined when the league has none. */
export type RuleRead = (level: Level, key: string) => number | undefined;

/**
 * The decisions K7 owns. The default policy grades by observation (D6.4.2) and fills by need; the
 * front office AI (front-office `gm`) binds here once its barrel exports it (CR-G76-1).
 */
export interface RosterPolicy {
  /** Board score of a player for a team: higher is wanted more. Must read observed grades only (K9). */
  readonly boardScore?: (ctx: GradeContext, teamId: number, personId: number, need: number) => number;
  /** The player a team takes from the candidates; 'pass' to take nobody now; null to leave the choice to the default board. */
  readonly pick?: (ctx: PolicyContext, teamId: number, candidates: readonly number[], phase: Phase) => number | 'pass' | null;
  /** The players a team keeps at the cutdown (M6), or null for the default. Must keep `limit` with the minimums filled. */
  readonly cutdown?: (ctx: PolicyContext, teamId: number, roster: readonly number[], limit: number, minByPosition: Readonly<Record<string, number>>) => readonly number[] | null;
  /**
   * K7.3.1 rule 3 and C8.3.2 after the cutdown (M6): players other clubs just cut are on the street. The one
   * this team signs from `candidates` and the player it releases to make room for him, or null for none.
   */
  readonly streetSign?: (ctx: PolicyContext, teamId: number, candidates: readonly number[]) => { readonly sign: number; readonly drop: number } | null;
  /**
   * K7.4.1 rule 3 at the start of the offseason: the players whose contracts have run out that the club will not
   * re-sign at their price (more than his walk-away number). They go to free agency (TO-30). Null keeps everyone.
   */
  readonly letWalk?: (ctx: PolicyContext, teamId: number) => readonly number[] | null;
  /**
   * C8.1.1, CBA Art. 8 to 10 (AK-01): terms an AI club sets on expiring players it keeps (tags and tenders), read
   * after `letWalk`. Players it keeps with no terms here re-sign at the market as before (TO-30).
   */
  readonly keepTerms?: (ctx: PolicyContext, teamId: number) => readonly KeptPlayer[];
  /**
   * C8.1.1 rule 4, CBA Art. 9 s.3 (OS-01): the best offer sheet one of `bidders` signs with a restricted player
   * another club tendered, or null when none would. `compRound` is the pick the tender's level would cost (null: none).
   */
  readonly offerSheet?: (ctx: PolicyContext, rfa: TenderedRfa, bidders: readonly number[]) => OfferSheetBid | null;
  /** OS-02: whether the prior club matches an offer sheet (its right of first refusal, CBA Art. 9 s.3). */
  readonly matchOffer?: (ctx: PolicyContext, teamId: number, personId: number, bid: OfferSheetBid) => boolean;
  /** K7.5.1: a college program's offers to ready recruits, best first, for `openPlaces` places; null for the default signing order. */
  readonly recruitOffers?: (ctx: PolicyContext, teamId: number, candidates: readonly number[], openPlaces: number) => readonly number[] | null;
  /**
   * T4.5.2: letters already signed through the recruiting system, person id to team id. Ready recruits with a
   * letter sign there first while the team has a place; the rest go to `recruitOffers` or the default fill.
   */
  readonly recruitSignings?: (ctx: PolicyContext) => ReadonlyMap<number, number> | null;
  /**
   * K7.7.1 `early_contact_player` (C8, C11.6.2): before free agency opens, the free agent this team reaches ahead
   * of the order, or null. `slot` is the team's place in the signing order (0 picks first). The policy raises
   * the act itself through the L8.2.5 pipeline; a returned id is the illegal effect: the team signs him first.
   */
  readonly earlyContact?: (ctx: PolicyContext, teamId: number, candidates: readonly number[], slot: number) => number | null;
  /** The user's club and what he settled in the offseason window (the live draft room and the free agent market), or null. */
  readonly userBoards?: (world: LiveWorld) => UserBoards | null;
}

/**
 * One list of the user's (M3.6.2, L5.2.1): his order, best first, and how it counts. `decide`: he holds the
 * field, so his order is the club's (the first legal name on it is the choice; past his list the personnel
 * man's board fills). `advise`: someone else holds it, so his order is a voice the holder's general manager
 * blends at his coach voice weight (K7.1.1 rule 3, M3.6.2 rule 2), the same blend `gm.buildBoard` uses.
 */
export interface UserVoice { readonly order: readonly number[]; readonly mode: 'decide' | 'advise' }

/** One selection of a draft the user's club ran live (C7.3.1): the slot, the club that used it and the player. */
export interface DraftedSlot { readonly overall: number; readonly clubId: number; readonly personId: number }

/** Contract terms agreed in the window (C8.2.1, C8.3): yearly salary, length and fully guaranteed years first. */
export interface AgreedTerms { readonly apyCents: number; readonly years: number; readonly guaranteedYears: number }

/**
 * How the user's club kept one of its own expiring players (C8.1.1, C6 Art. 10): a franchise or transition tag,
 * a restricted or exclusive rights tender, or a new contract. The world keeps him on the roster at these terms.
 */
export interface KeptPlayer extends AgreedTerms {
  readonly personId: number;
  readonly how: 'franchise_exclusive' | 'franchise' | 'transition' | 'rfa_tender' | 'erfa_tender' | 're_signed';
  /** RFA tenders: the round of the pick the tender's level yields if he leaves on an offer sheet (null: right of first refusal only). */
  readonly compRound?: number | null;
}

/** A restricted player on a tender, as an offer-sheet bidder sees him (OS-01). */
export interface TenderedRfa { readonly personId: number; readonly priorClubId: number; readonly tenderCents: number; readonly compRound: number | null }

/** An offer sheet a club signed with a restricted player (Principal Terms, CBA Art. 9 s.3(e)). */
export interface OfferSheetBid extends AgreedTerms { readonly newClubId: number }

/**
 * OS-03, CBA Art. 9 s.3: an AI club's offer sheet on one of the user's tendered restricted players, as the free
 * agent screen showed it, and the user's answer (match: he stays at the sheet's terms; or let him go for the pick).
 */
export interface UserOfferSheet extends TenderedRfa { readonly bid: OfferSheetBid; readonly matched: boolean }

/** The user's club and his lists for the coming offseason's moves (the draft room and free agency screens). */
export interface UserBoards {
  readonly teamId: number;
  /** C7 picks (L5.2.1 `final_say_draft`). */
  readonly draft?: UserVoice;
  /** C8 signings: free agents and undrafted players (L5.2.1 `final_say_roster`, M3 "signings"). */
  readonly signings?: UserVoice;
  /**
   * The coaching staff's draft order from its own pro days, workouts and grades (F-draft-circuit-0005): `decide`
   * when the head coach holds the draft (L5.2.1), so the staff's order is the club's over the prospects it graded;
   * `advise` otherwise, blended at the general manager's coach voice weight. Applied before the user's own list.
   */
  readonly staffDraft?: UserVoice;
  /** C7.3.1: this year's draft as run live in the draft room, every selection. When present the moves step takes it as the draft. */
  readonly draftResult?: readonly DraftedSlot[];
  /** C7.2.3: picks that changed hands in the draft room, pick id (`<year>-r<round>-c<club>`) to new owner. Applied to any year's ledger. */
  readonly pickOwners?: Readonly<Record<string, number>>;
  /** C8.1.1, Art. 10: the user's own expiring players he kept, at their terms. The rest of his expiring players walk. */
  readonly keep?: readonly KeptPlayer[];
  /** C8.2.1: free agents who agreed terms with the user's club in the window; they sign first when the market opens. */
  readonly agreements?: readonly (AgreedTerms & { readonly personId: number })[];
  /**
   * C11.6.2, FM-05: other clubs' players the user's club reached before the negotiating window (the market's
   * early contacts). The moves step logs each as the user's own act through the L8.2.5 pipeline (TM-01).
   */
  readonly earlyContacts?: readonly number[];
  /** OS-03: AI offer sheets on the user's tendered restricted players and his answers, settled when the market opens. */
  readonly offerSheets?: readonly UserOfferSheet[];
}

/** Which choice a pick is (C7, C8, X11.1.1, T4). */
export interface Phase {
  readonly kind: 'free_agent' | 'draft' | 'undrafted' | 'recruit' | 'walk_on';
  readonly round?: number;
  readonly rounds?: number;
}

/** What a policy may read during one offseason cycle. One object per cycle: a policy may cache by it. */
export interface PolicyContext {
  /** The step this cycle runs in: its streams, its tier reader and the history log. */
  readonly ctx: StepContext;
  readonly world: LiveWorld;
  readonly b: TurnoverBinding;
  readonly season: number;
  readonly grades: GradeContext;
  /** Round of this year's draft each drafted player went in. */
  readonly draftedRound: ReadonlyMap<number, number>;
}

export interface TurnoverBinding {
  readonly content: WorldContent;
  readonly rule: RuleRead;
  readonly policy?: RosterPolicy;
  /**
   * Optional: runs many players' development years at once (a worker pool the composition root binds; the
   * world itself stays single-threaded and pure). It must return, in job order, exactly the block
   * `developmentJobResult` gives for each job; the step applies them in person id order either way.
   */
  readonly developBatch?: DevelopmentBatchPort;
  /**
   * Optional: a person's running staff-work totals (the career staff work week, S3.1.1), for the S4.3.2 boss
   * reviews of assistants. Absent: nobody is reviewed on his work (history runs, worlds with no career).
   */
  readonly workRecord?: WorkRecordPort;
  /**
   * Optional (E4.2.2 relationship term, monthly; L5.1.2 owner meetings): the decider's relationship with the head
   * coach he judges, 0 to 100 (the L1.1.1 record's trust), or null when no record is kept. A career binds the
   * relationship store here; the history runs keep no records, so they bind nothing and the term never runs.
   */
  readonly relationship?: RelationshipPort;
}

export type RelationshipPort = (world: LiveWorld, deciderPersonId: number, subjectPersonId: number) => number | null;

/** One player's development year as plain data, so another thread can run it (D7, D8). */
export interface DevelopmentJob {
  readonly personId: number;
  /** The season just played: the stream scope is [personId, season, step]. */
  readonly season: number;
  readonly seed: { readonly hi: number; readonly lo: number };
  readonly position: string;
  /** D1.1.1 age entering the next season. */
  readonly ageYears: number;
  readonly playing: PlayingBlock;
  readonly facets: Readonly<Record<string, number>>;
  readonly role: 'starter' | 'backup';
  /** D7.3.1 teaching multiplier of his room coach on the coached attributes; absent = 1 (not on a roster). */
  readonly teaching?: number;
  /** In-season weekly reps from the seat team's practice ledger (practice-ledger.ts); absent = default reps. */
  readonly inSeasonReps?: Readonly<Partial<Record<AttributeId, number>>>;
}

export type DevelopmentBatchPort = (jobs: readonly DevelopmentJob[]) => readonly PlayingBlock[];

export interface GradeContext {
  readonly world: LiveWorld;
  /** Observed grade of a player by a team this season (D6.4.2). Cached per team and player. */
  grade(teamId: number, personId: number): number;
  /** The same look with its evidence variance (D6.4.2), for the front office's belief. */
  belief(teamId: number, personId: number): { readonly mean: number; readonly variance: number };
  /** The public look (media boards, no evaluator lean): what any club knows of the league (K7.2.1 baseline). */
  publicGrade(personId: number): number;
  /**
   * TO-41: the club's interview looks at a prospect it brought in or saw at its local day (mental attributes and
   * character facets, never a number on a screen), or null when it did not see him. Only the roster cycle's
   * grade context (with the draft pool) has any.
   */
  interview?(teamId: number, personId: number): readonly InterviewLook[] | null;
  /**
   * The parts of a club's grade that do not read the census, for a context with no draft pool: the look's value
   * and its weight against the prior, so that `grade` is exactly `m0 + w * (value - m0)` with `m0` from
   * `priorMean`. Both are worked from the player's playing block, the club's lean and the season only, so a
   * caller may keep them while the block stands (the transfer market, portal/step.ts). Null with a draft pool
   * (visits and circuit looks join the posterior) or for a person who is not a player.
   */
  filmPart?(teamId: number, personId: number): { readonly value: number; readonly w: number } | null;
  /** The census prior mean a club's look at this player is pulled toward (D6.4.1), in this context. */
  priorMean?(teamId: number, personId: number): number;
}

interface PreLook {
  readonly p: PersonRecord;
  readonly filmed: boolean;
  readonly len: number;
  readonly obs: { readonly value: number; readonly variance: number };
  readonly post: { readonly mean: number; readonly variance: number };
}

/**
 * One raw look (before the census prior) with every input its value is drawn from besides its stream key
 * (team, person, season): reused only when all of them match, so a reused look is the look a fresh draw makes.
 */
interface RawLook { readonly season: number; readonly truth: number; readonly seasons: number; readonly leniency: number; readonly value: number; readonly variance: number }
/** Team id (-1 for the public look) to person key (id * 4 + filmed * 2 + own club) to his raw look. */
export type RawLooks = Map<number, Map<number, RawLook>>;

/**
 * What a run of grade contexts made one after another can share. `raw` is exact anywhere (each look carries
 * its inputs and is redrawn when one differs), so it may outlive a pass. `looks`, `leniency` and `evaluators`
 * hold for one pass only: while no playing block changes in place, no job changes and the season is the same
 * (the transfer portal's market pass, where only rosters move). The census prior is never shared: it reads
 * the rosters. Sharing never changes a grade.
 */
export interface GradeShare {
  readonly looks: WeakMap<object, number>;
  readonly raw: RawLooks;
  readonly leniency: Map<number, number>;
  readonly evaluators: Map<number, number>;
}

function rawOf(raw: RawLooks, teamId: number): Map<number, RawLook> {
  let m = raw.get(teamId);
  if (m === undefined) { m = new Map(); raw.set(teamId, m); }
  return m;
}

/** A share for one pass; pass `raw` to keep raw looks from earlier passes. */
export function gradeShare(raw: RawLooks = new Map()): GradeShare {
  return { looks: new WeakMap(), raw, leniency: new Map(), evaluators: new Map() };
}

/** The raw look in `m` under `k` if all its inputs match, else a fresh draw stored there. */
function rawLook(m: Map<number, RawLook> | undefined, k: number, season: number, truth: number, seasons: number, leniency: number, draw: () => { value: number; variance: number }): { value: number; variance: number } {
  const hit = m?.get(k);
  if (hit !== undefined && hit.season === season && hit.truth === truth && hit.seasons === seasons && hit.leniency === leniency) return hit;
  const d = draw();
  m?.set(k, { season, truth, seasons, leniency, value: d.value, variance: d.variance });
  return d;
}

interface IdIndex { readonly of: readonly { readonly id: number }[]; readonly length: number; readonly at: Map<number, number> }
const TEAM_INDEX = new WeakMap<LiveWorld, IdIndex>();
const COMP_INDEX = new WeakMap<LiveWorld, IdIndex>();
/** Position of the first element with each id, rebuilt when the array or its length changes. */
function indexOf(cache: WeakMap<LiveWorld, IdIndex>, world: LiveWorld, list: readonly { readonly id: number }[]): IdIndex {
  let ix = cache.get(world);
  if (!ix || ix.of !== list || ix.length !== list.length) {
    const at = new Map<number, number>();
    for (let i = 0; i < list.length; i++) if (!at.has(list[i]!.id)) at.set(list[i]!.id, i);
    ix = { of: list, length: list.length, at };
    cache.set(world, ix);
  }
  return ix;
}
/** The first element with an id (as `find` gives), through the index; checked against the array so a replaced slot is still read live. */
function byId<T extends { readonly id: number }>(cache: WeakMap<LiveWorld, IdIndex>, world: LiveWorld, list: readonly T[], id: number): T | undefined {
  let i = indexOf(cache, world, list).at.get(id);
  if (i !== undefined && list[i]?.id !== id) { cache.delete(world); i = indexOf(cache, world, list).at.get(id); }
  return i === undefined ? undefined : list[i];
}

export function levelOfTeam(world: LiveWorld, teamId: number): Level {
  const t = byId(TEAM_INDEX, world, world.teams, teamId);
  const c = t && byId(COMP_INDEX, world, world.competitions, t.competitionId);
  if (!c) throw new Error(`team ${teamId} has no competition`);
  return c.level as Level;
}

/**
 * Competitions the season session can build a season for, so the only ones a user may coach in (career seat, first
 * job, job market, new-game team pick). The season builders (season/leagues.ts) play the pro league and the top
 * college subdivision only: buildCollegeSeason takes the first college level of the content, and the world builds
 * its college competitions in that level order (generation/structures.ts), so the top subdivision is the college
 * competition with the lowest id. A lower subdivision (college_second) has teams and games in the world but no
 * season the user could play, so a seat there stopped the season ("seat team N is not in the competition").
 */
export function seatableCompetitionIds(world: LiveWorld): ReadonlySet<number> {
  // The lowest-id competition of each level: the pro league (one) and the top college subdivision.
  const lowest = new Map<string, number>();
  for (const c of world.competitions) {
    const cur = lowest.get(c.level);
    if (cur === undefined || c.id < cur) lowest.set(c.level, c.id);
  }
  const out = new Set<number>(lowest.values());
  return out;
}

/** Whether a user may hold a seat on this team: its competition has a season the user can play (seatableCompetitionIds). */
export function seatableTeam(world: LiveWorld, teamId: number): boolean {
  const t = byId(TEAM_INDEX, world, world.teams, teamId);
  return !!t && seatableCompetitionIds(world).has(t.competitionId);
}

export function specOf(b: TurnoverBinding, world: LiveWorld, teamId: number): LevelSpec {
  return b.content.levels[levelOfTeam(world, teamId)];
}

/** Position targets on a full roster: the real mix scaled to the roster limit, as founding does (X10.2.2). */
const TARGETS = new WeakMap<LevelSpec, Readonly<Record<string, number>>>();
export function positionTargets(spec: LevelSpec): Readonly<Record<string, number>> {
  let t = TARGETS.get(spec);
  if (!t) { t = Object.freeze(scaleMix(spec.rosterMix, spec.rosterLimit)); TARGETS.set(spec, t); }
  return t;
}

const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, x) => a + x, 0) / xs.length);

/** The whole-player value the evaluator looks at: the mean of the true attributes, read only inside `observe`. */
// A playing block's whole-player value, kept for as long as the block lives. Blocks are never changed in place
// (every change is a new block, loop/packed-playing.ts), and the value reads nothing but the block and the fixed
// development numbers, so one value serves every grade context and pass that sees the block: the portal market
// re-made its context after every signing and recomputed every college player's value each week (profile 2026-11-30).
const LOOK_VALUES = new WeakMap<object, number>();

function lookValue(p: PersonRecord, _memo?: WeakMap<object, number>): number {
  const playing = p.playing;
  if (!playing) return 0;
  // The whole-player value (development value.ts): worked attributes plus the speed term, so a player who
  // loses a step is seen to (D8.2.1).
  const hit = LOOK_VALUES.get(playing);
  if (hit !== undefined) return hit;
  const v = development.wholePlayerValue(DEV, playing, development.familyOf(playing.position));
  LOOK_VALUES.set(playing, v);
  return v;
}

/**
 * TO-21: seasons of film a look at a rostered player pools, by the D6.1.1 precision-weighted update: his seasons
 * in the pro league (credited seasons plus this one), up to `grade.pooledSeasonsMax`. A one-season look made the
 * same veteran a star one year and ordinary the next, so clubs paid on one look and cut on the next.
 */
function pooledSeasons(p: PersonRecord): number {
  const seasons = 1 + (p.playing?.eligibility.pro.creditedSeasons ?? 0);
  return Math.min(param('grade.pooledSeasonsMax'), seasons);
}

/** A player with at least one credited pro season has film a club can watch, rostered or not (TO-21). */
function hasFilm(p: PersonRecord): boolean {
  return (p.playing?.eligibility.pro.creditedSeasons ?? 0) > 0;
}

/**
 * Observed grades, one look per team and player per season (D6.4.2: truth plus evaluator lean plus noise),
 * pooling a veteran's seasons of film (TO-21) and, for a club's look, updating the D6.4.1 prior (TO-22). An
 * individual's truth is read only through `scouting.observe`; the prior's census mean is a population average
 * at the position and level (D6.4.1 `positionLevelMean`), never one player's value.
 */
export interface GradeContextOptions {
  /**
   * The coming draft's pool. When given, every pro club but the user's adds its assistants' pro day looks at
   * these prospects (TO-40, circuit.ts); the user's club runs its own circuit in the career.
   */
  readonly prospects?: readonly number[];
  /** The clubs that draft from that pool (`draftingClubs`): only their staffs go on the circuit. */
  readonly circuitTeams?: ReadonlySet<number>;
}

export function gradeContext(world: LiveWorld, rosteredIds: ReadonlySet<number>, opts: GradeContextOptions = {}, share?: GradeShare): GradeContext {
  const cache = new Map<number, Map<number, { mean: number; variance: number }>>();
  const pub = new Map<number, number>();
  const leniency = share?.leniency ?? new Map<number, number>();
  const looks = share?.looks ?? new WeakMap<object, number>();
  const raw = share?.raw;
  const season = world.date.seasonYear;
  // Jobs do not change while a grade context lives (it is made inside one development or roster pass, after
  // the coach moves), so each team's evaluator is found once.
  const evaluators = share?.evaluators ?? new Map<number, number>();
  const evaluatorOf = (teamId: number): number => {
    let e = evaluators.get(teamId);
    if (e === undefined) {
      e = 0;
      for (const j of world.jobs.values()) if (j.teamId === teamId && j.positionId === 'pos:head_coach' && j.holderPersonId !== null) { e = j.holderPersonId; break; }
      evaluators.set(teamId, e);
    }
    return e;
  };
  // TO-22, D6.1.1 and D6.4.1: a look updates the public prior, it does not replace it. The prior mean is the
  // position and level average of the population the public facts place him in (D6.4.1: unbiased across that
  // population): a player with no credited pro season against the rostered players with none (the camp's
  // rookies), anyone else against the rostered veterans, at the evaluating club's level (TO-24). With no rookie
  // rostered (before the draft) the veterans' mean stands in; prospects are then only ranked among themselves. Its sd is D6.4.1's 12 for a prospect with no film, 8 with some film, 6 for an established
  // player (film pooled to the cap).
  const census = new Map<string, number>();
  const censusSums = new Map<Level, Map<string, { sum: number; n: number }>>();
  const isRookie = (q: PersonRecord) => (q.playing?.eligibility.pro.creditedSeasons ?? 0) === 0;
  const censusMean = (level: Level, position: string, rookie: boolean): number => {
    const k = `${level}:${position}:${rookie}`;
    let m = census.get(k);
    if (m === undefined && share) {
      // With a share the rosters do not change while this context lives (see GradeShare), so one walk of the
      // level's rosters fills every position's sums, adding in the same order as the walk per key below.
      let sums = censusSums.get(level);
      if (sums === undefined) {
        sums = new Map();
        for (const [tid, ids] of world.rosters) {
          if (levelOfTeam(world, tid) !== level) continue;
          for (const id of ids) {
            const q = world.people.get(id);
            const pos = q?.playing?.position;
            if (pos === undefined) continue;
            const sk = `${pos}:${isRookie(q!)}`;
            let e = sums.get(sk);
            if (!e) { e = { sum: 0, n: 0 }; sums.set(sk, e); }
            e.sum += lookValue(q!, looks); e.n++;
          }
        }
        censusSums.set(level, sums);
      }
      const e = sums.get(`${position}:${rookie}`);
      m = e && e.n > 0 ? e.sum / e.n : rookie ? censusMean(level, position, false) : 0;
      census.set(k, m);
    }
    if (m === undefined) {
      let sum = 0, n = 0;
      const add = (q: PersonRecord | undefined) => {
        if (q?.playing?.position !== position || isRookie(q) !== rookie) return;
        sum += lookValue(q, looks); n++;
      };
      for (const [tid, ids] of world.rosters) {
        if (levelOfTeam(world, tid) !== level) continue;
        for (const id of ids) add(world.people.get(id));
      }
      m = n > 0 ? sum / n : rookie ? censusMean(level, position, false) : 0;
      census.set(k, m);
    }
    return m;
  };
  // The census mean by level, position and rookie flag, through nested maps (no key string per look), and each
  // team's level once: the transfer market asks for a prior on every entrant from every program each week.
  const teamLevels = new Map<number, Level>();
  const priorMeans = new Map<Level, Map<string, [number | undefined, number | undefined]>>();
  const priorMean = (teamId: number, position: string, rookie: boolean): number => {
    let level = teamLevels.get(teamId);
    if (level === undefined) { level = levelOfTeam(world, teamId); teamLevels.set(teamId, level); }
    let byPos = priorMeans.get(level);
    if (byPos === undefined) { byPos = new Map(); priorMeans.set(level, byPos); }
    let pair = byPos.get(position);
    if (pair === undefined) { pair = [undefined, undefined]; byPos.set(position, pair); }
    const i = rookie ? 0 : 1;
    let m = pair[i];
    if (m === undefined) { m = censusMean(level, position, rookie); pair[i] = m; }
    return m;
  };
  const priorOf = (teamId: number, p: PersonRecord, filmed: boolean): { m0: number; v0: number } => {
    const info: scouting.PublicInformation = !filmed ? 'none' : pooledSeasons(p) >= param('grade.pooledSeasonsMax') ? 'established_starter' : 'production';
    const sd0 = scouting.priorSd(info);
    return { m0: priorMean(teamId, p.playing!.position, isRookie(p)), v0: sd0 * sd0 };
  };
  const withPrior = (teamId: number, p: PersonRecord, filmed: boolean, value: number, variance: number): { mean: number; variance: number } => {
    const { m0, v0 } = priorOf(teamId, p, filmed);
    const w = v0 / (v0 + variance);
    return { mean: m0 + w * (value - m0), variance: (v0 * variance) / (v0 + variance) };
  };
  // TO-23, D6.1.1: pooled film is the same film. Each season's look at a player is drawn once (its stream is keyed
  // by that season, not by today), and a pooled look is the precision-weighted mean of the seasons in the window,
  // so next year's grade shares all but one season with this year's. Fresh noise each year reshuffled near-equal
  // players every cutdown, which real clubs, watching the same tape, do not do.
  const pooledLook = (truth: number, source: scouting.EvidenceSource, units: number, seasons: number, leniency: number, evaluator: { id: number; line: string }, rng: (seasonYear: number) => ReturnType<typeof stream>) => {
    let sum = 0, variance = 0;
    for (let k = 0; k < seasons; k++) {
      const item = scouting.observe(truth, {
        attribute: 'overall', source, units, date: world.date, evaluator, skill: param('grade.aiSkill'), estimateMean: 0, opponent: null,
      }, { leniency, playerOffset: 0, schemeOffset: 0 }, rng(season - k));
      sum += item.value; variance = item.variance;
    }
    return { value: sum / seasons, variance: variance / seasons };
  };
  // TO-25, D6.4.2: a filmed player's season is graded snap by snap, not from his line of stats. His own club has
  // its game film and practice (game_film), another club cuts up his games (opponent_film), the public reads the
  // charting services (grading_service), each over `grade.filmSnapsPerSeason` snaps a season. The club each
  // player was with when this context was made (the start of the roster cycle, or the development pass) is his
  // own club. A season-stats look (sd 11 a season) left a veteran's public percentile, and so his market price,
  // mostly noise.
  const clubAtStart = new Map<number, number>();
  for (const [tid, ids] of world.rosters) for (const id of ids) clubAtStart.set(id, tid);
  const lookOf = (p: PersonRecord, filmed: boolean, source: scouting.EvidenceSource, leniency: number, evaluator: { id: number; line: string }, rng: (seasonYear: number) => ReturnType<typeof stream>) =>
    filmed
      ? pooledLook(lookValue(p, looks), source, param('grade.filmSnapsPerSeason'), pooledSeasons(p), leniency, evaluator, rng)
      : pooledLook(lookValue(p, looks), 'workout', param('grade.workoutUnits'), 1, leniency, evaluator, rng);
  // TO-40: other clubs' staffs on the draft circuit. One club's pro day schedule is worked out once.
  const prospectSet = opts.prospects ? new Set(opts.prospects) : null;
  let calendar: CircuitCalendar | null = null;
  const seatClub = prospectSet ? userClub(world) : null;
  const circuit = new Map<number, ReadonlyMap<number, number>>();
  const circuitLooks = (teamId: number, personId: number): number => {
    if (!prospectSet?.has(personId) || teamId === seatClub || !opts.circuitTeams?.has(teamId)) return 0;
    let m = circuit.get(teamId);
    if (m === undefined) { m = clubCircuitLooks(world, teamId, (calendar ??= circuitCalendar(world, season, opts.prospects!))); circuit.set(teamId, m); }
    return m.get(personId) ?? 0;
  };
  // TO-41: facility visits and local days. A club's visit list is the top of its board before the visits.
  const pre = new Map<number, Map<number, PreLook>>();
  const visitsOf = new Map<number, ClubVisits>();
  let schools: ReadonlyMap<number, number> | null = null;
  const usual = new Map<string, number>();
  const usualOf = (position: string) => (attribute: string): number => {
    const family = development.familyOf(position);
    const k = `${family}:${attribute}`;
    let m = usual.get(k);
    if (m === undefined) {
      let sum = 0, n = 0;
      for (const id of opts.prospects ?? []) {
        const pl = world.people.get(id)?.playing;
        const v = pl?.attributes[attribute];
        if (pl && typeof v === 'number' && development.familyOf(pl.position) === family) { sum += v; n++; }
      }
      m = n > 0 ? sum / n : 50;
      usual.set(k, m);
    }
    return m;
  };
  const visited = (teamId: number, personId: number): 'visit' | 'local' | null => {
    if (!prospectSet?.has(personId) || teamId === seatClub || !opts.circuitTeams?.has(teamId)) return null;
    let v = visitsOf.get(teamId);
    if (v === undefined) {
      schools ??= schoolsOf((calendar ??= circuitCalendar(world, season, opts.prospects!)));
      v = clubVisits(world, teamId, opts.prospects!, schools, (id) => preLook(teamId, id)?.post.mean ?? -Infinity);
      visitsOf.set(teamId, v);
    }
    return v.locals.has(personId) ? 'local' : v.visits.has(personId) ? 'visit' : null;
  };
  const interviews = new Map<number, Map<number, readonly InterviewLook[]>>();
  const interviewOf = (teamId: number, personId: number): readonly InterviewLook[] | null => {
    if (visited(teamId, personId) === null) return null;
    let byPerson = interviews.get(teamId);
    if (byPerson === undefined) { byPerson = new Map(); interviews.set(teamId, byPerson); }
    let l = byPerson.get(personId);
    if (l === undefined) {
      l = aiInterview(world, teamId, evaluatorOf(teamId), personId, usualOf(world.people.get(personId)!.playing!.position));
      byPerson.set(personId, l);
    }
    return l;
  };
  // The look before any visit: film or workout, plus the club's circuit looks (TO-40), and its posterior.
  const preLook = (teamId: number, personId: number): PreLook | null => {
    let byPerson = pre.get(teamId);
    if (byPerson === undefined) { byPerson = new Map(); pre.set(teamId, byPerson); }
    const hit = byPerson.get(personId);
    if (hit !== undefined) return hit;
    const p = world.people.get(personId);
    if (!p?.playing) return null;
    let len = leniency.get(teamId);
    if (len === undefined) { len = scouting.drawLeniency(stream(world.seed, 'world.turnover.lean', [teamId, season])); leniency.set(teamId, len); }
    // TO-21: a rostered player, or a veteran out of work, has film; a prospect has only his workout.
    const filmed = rosteredIds.has(personId) || hasFilm(p);
    const source = clubAtStart.get(personId) === teamId ? 'game_film' : 'opponent_film';
    const draw = () => lookOf(p, filmed, source, len!, { id: evaluatorOf(teamId), line: `team:${teamId}` },
      (s) => stream(world.seed, 'world.turnover.look', [teamId, personId, s]));
    let item: { value: number; variance: number };
    if (raw) {
      // rawLook's own check, made before the draw is built: most looks in a pass were drawn in an earlier one.
      const m = rawOf(raw, teamId), k = personId * 4 + (filmed ? 2 : 0) + (source === 'game_film' ? 1 : 0);
      const truth = lookValue(p, looks), seasons = filmed ? pooledSeasons(p) : 1;
      const h = m.get(k);
      item = h !== undefined && h.season === season && h.truth === truth && h.seasons === seasons && h.leniency === len ? h : rawLook(m, k, season, truth, seasons, len, draw);
    } else item = draw();
    let obs = { value: item.value, variance: item.variance };
    const n = circuitLooks(teamId, personId);
    if (n > 0) {
      // Each staff look is one workout (`grade.workoutUnits`), pooled with the film by precision.
      const w = pooledLook(lookValue(p, looks), 'workout', param('grade.workoutUnits') * n, 1, len, { id: evaluatorOf(teamId), line: `team:${teamId}` },
        (s) => stream(world.seed, 'world.turnover.circuit', [teamId, personId, s]));
      const v = 1 / (1 / item.variance + 1 / w.variance);
      obs = { value: v * (item.value / item.variance + w.value / w.variance), variance: v };
    }
    const out: PreLook = { p, filmed, len, obs, post: withPrior(teamId, p, filmed, obs.value, obs.variance) };
    byPerson.set(personId, out);
    return out;
  };
  const look = (teamId: number, personId: number): { mean: number; variance: number } => {
    let byPerson = cache.get(teamId);
    if (byPerson === undefined) { byPerson = new Map(); cache.set(teamId, byPerson); }
    const hit = byPerson.get(personId);
    if (hit !== undefined) return hit;
    const b = preLook(teamId, personId);
    if (b === null) return { mean: 0, variance: 0 };
    let out = b.post;
    const kind = visited(teamId, personId);
    if (kind !== null) {
      const { p, filmed, len } = b;
      let obs = b.obs;
      if (kind === 'local') {
        // F-draft-circuit-0012: locals work out at the local day, one more workout pooled by precision.
        const w = pooledLook(lookValue(p, looks), 'workout', param('grade.workoutUnits'), 1, len, { id: evaluatorOf(teamId), line: `team:${teamId}` },
          (s) => stream(world.seed, 'world.turnover.localday', [teamId, personId, s]));
        const v = 1 / (1 / obs.variance + 1 / w.variance);
        obs = { value: v * (obs.value / obs.variance + w.value / w.variance), variance: v };
      }
      const part = mentalPart(p.playing!.position, interviewOf(teamId, personId) ?? [], usualOf(p.playing!.position));
      if (part === null) out = withPrior(teamId, p, filmed, obs.value, obs.variance);
      else {
        const { m0, v0 } = priorOf(teamId, p, filmed);
        out = partUpdate(m0, v0, part.prior, part.share, obs, part);
      }
    }
    byPerson.set(personId, out);
    return out;
  };
  return {
    world,
    grade: (teamId, personId) => look(teamId, personId).mean,
    filmPart(teamId, personId) {
      if (prospectSet) return null;
      const b = preLook(teamId, personId);
      if (b === null) return null;
      const { v0 } = priorOf(teamId, b.p, b.filmed);
      return { value: b.obs.value, w: v0 / (v0 + b.obs.variance) };
    },
    priorMean(teamId, personId) {
      const p = world.people.get(personId)!;
      return priorMean(teamId, p.playing!.position, isRookie(p));
    },
    belief: look,
    interview: interviewOf,
    publicGrade(personId) {
      const hit = pub.get(personId);
      if (hit !== undefined) return hit;
      const p = world.people.get(personId);
      if (!p?.playing) return 0;
      const filmed = rosteredIds.has(personId) || hasFilm(p);
      const draw = () => lookOf(p, filmed, 'grading_service', 0, { id: 0, line: 'public' }, (s) => stream(world.seed, 'world.turnover.public', [personId, s]));
      const item = raw ? rawLook(rawOf(raw, -1), personId * 4 + (filmed ? 2 : 0), season, lookValue(p, looks), filmed ? pooledSeasons(p) : 1, 0, draw) : draw();
      pub.set(personId, item.value);
      return item.value;
    },
  };
}

export function rosteredSet(world: LiveWorld): Set<number> {
  const out = new Set<number>();
  for (const ids of world.rosters.values()) for (const id of ids) out.add(id);
  return out;
}

export function ageIn(p: PersonRecord, seasonYear: number): number {
  return seasonYear - p.birthDate.seasonYear;
}
