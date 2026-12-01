// The league's roster state from the live world (G-15, C5; the roster moves screen's `LeagueRosters`): every club of
// the seat's competition with the players the world rosters hold, each with the player facts the roster rules test
// (C5.1.2, C5.3.1: service, position, injury), signed in through the roster engine itself so every limit is checked
// the way a move is. A move the user files goes through the same engine and, when it is accepted, the clubs it
// touched are written back to the world's rosters, so the world's games, development and the season point see it.
//
// Decisions (DECISIONS.md LR-01 to LR-04):
// LR-01 The world keeps each club's players and, beside them, the list each one sits on (world loop roster-lists:
//       active, practice squad, a reserve list). A move writes the club's entries back with their lists; reading
//       the world places every player on his list again, so a practice squad signing never counts against the
//       53. A reserve player read back from the world starts his reserve stay at the club's current game (the
//       year's own roster state, saved with the career, keeps the exact stay).
// LR-02 Pension credited seasons read the world's credited seasons; games on an active list in the last accrued
//       season are not counted by the world yet and read 0 (ASSUMPTION, A5.2.1).
// LR-03 Injured: an open medical case in the world's health state (D11). Medically cleared: no case the staff know
//       of is "not cleared" (world health `isOut`). Non-football injuries are not told apart yet and read false.
// LR-05 A rule group (practice squad, reserve lists, waivers, game day, cuts) whose keys are not all in the league
//       rules file is left out whole, never filled with a guessed value (Q6: every rule value cites a fact), and is
//       listed in `unsourced` so the screen can say those rules are not checked yet. Pro: every group sourced (PR 439).
// LR-04 A world roster over the season limit after the roster deadline keeps the league in the offseason phase and
//       lists the clubs over (the cutdown is the user's or the AI front office's move, not this builder's).
import { roster } from '@gm/league';
import type { RuleSet } from '@gm/schema';
import { loop } from '@gm/world';

type LiveWorld = loop.LiveWorld;

/** Position codes that count as offensive linemen and quarterbacks (F1 position list, C5.2.1, C5.2.2). */
const LINEMEN = new Set(['OL', 'OT', 'OG', 'C', 'T', 'G', 'LT', 'LG', 'RG', 'RT']);
const QUARTERBACKS = new Set(['QB']);

export interface WorldRosters {
  readonly state: roster.LeagueRosters;
  readonly rules: roster.RosterRules;
  /** Rule groups left out because the league rules file lacks one of their keys (LR-05): the group's first key and the missing key. */
  readonly unsourced: readonly { readonly group: string; readonly missing: string }[];
  /** Clubs whose world roster did not fit a limit, with the engine's reason. */
  readonly over: readonly { readonly clubId: number; readonly rule: string; readonly message: string }[];
}

interface PersonLike {
  readonly playing?: {
    readonly position?: string;
    readonly eligibility?: { readonly pro?: { readonly accruedSeasons?: number; readonly creditedSeasons?: number } };
  };
}

/** The world health step's state as read here (world health/binding.ts `HEALTH_KEY`; the world barrel does not export health yet). */
interface HealthCases { readonly cases?: readonly { readonly personId: number; readonly shown?: { readonly known?: boolean; readonly state?: string } }[] }
const HEALTH_KEY = 'health';

/** The roster rule facts of one world person (LR-02, LR-03). */
export function playerFactsOf(world: LiveWorld, personId: number): roster.PlayerFacts {
  const p = world.people.get(personId) as PersonLike | undefined;
  const pos = (p?.playing?.position ?? '').toUpperCase();
  const pro = p?.playing?.eligibility?.pro;
  const cases = ((world.systemState.get(HEALTH_KEY) as HealthCases | undefined)?.cases ?? []).filter((c) => c.personId === personId);
  return {
    personId, accruedSeasons: pro?.accruedSeasons ?? 0, pensionCreditedSeasons: pro?.creditedSeasons ?? 0, activeGamesInLastAccruedSeason: 0,
    offensiveLineman: LINEMEN.has(pos), quarterback: QUARTERBACKS.has(pos), practicedThisPreseason: true, internationalPathway: false,
    injured: cases.length > 0, nonFootballInjury: false, medicallyCleared: !cases.some((c) => c.shown?.known === true && c.shown.state === 'not_cleared'), countExempt: false,
  };
}

/** The instant the world stands at: its day, at ten in the morning (C5.7.1 transaction day). */
export function worldInstant(world: LiveWorld): roster.Instant {
  return { dayIndex: world.date.dayIndex, hour: 10 };
}

/** First key of each optional rule group `league.rosterRules` reads (roster/keys.ts): absent, the group is off. */
const GROUP_HEADS = ['aid.cancel_for_athletic_reasons', 'roster.active_limit', 'roster.practice_squad_size', 'roster.ir_min_games', 'waivers.claim_period_hours', 'trade.deadline_after_week'] as const;

const MISSING = /holds no rule (\S+)/;

/**
 * The roster rules from a rule set, leaving out every group a missing key would break (LR-05). Returns the rules
 * and the groups left out with the key each lacks.
 */
export function rosterRulesSourced(rs: RuleSet): { rules: roster.RosterRules; unsourced: { group: string; missing: string }[] } {
  const off = new Set<string>();
  const unsourced: { group: string; missing: string }[] = [];
  const view = (): RuleSet => {
    const keys = rs.keys().filter((k) => !off.has(k));
    return { ...rs, keys: () => keys };
  };
  for (let i = 0; i <= GROUP_HEADS.length; i++) {
    try { return { rules: roster.rosterRules(view()), unsourced }; } catch (e) {
      const missing = MISSING.exec(e instanceof Error ? e.message : '')?.[1];
      if (!missing) throw e;
      // The group whose removal clears this key's error.
      const head = GROUP_HEADS.find((h) => {
        if (off.has(h) || !rs.keys().includes(h)) return false;
        off.add(h);
        try { roster.rosterRules(view()); return true; } catch (e2) { return MISSING.exec(e2 instanceof Error ? e2.message : '')?.[1] !== missing; } finally { off.delete(h); }
      });
      if (!head) throw e;
      off.add(head);
      unsourced.push({ group: head, missing });
    }
  }
  throw new Error('league rosters: the roster rules could not be built');
}

/**
 * The roster state of the competition's clubs from the world's rosters. In the offseason (world week 0) the league
 * is in its offseason phase; once the season has started the roster deadline has passed (LR-04).
 */
export function leagueRostersFromWorld(world: LiveWorld, competitionId: number, rules: RuleSet): WorldRosters {
  const comp = world.competitions.find((c) => c.id === competitionId);
  if (!comp) throw new Error(`league rosters: no competition ${competitionId}`);
  const { rules: r, unsourced } = rosterRulesSourced(rules);
  const clubIds = [...comp.teamIds].sort((a, b) => a - b);
  let state = roster.emptyLeagueRosters(world.date.seasonYear, clubIds, worldInstant(world));
  const ids = clubIds.flatMap((c) => world.rosters.get(c) ?? []);
  const facts = roster.applyEvent(state, { type: 'set_player_facts', facts: ids.map((id) => playerFactsOf(world, id)) }, r);
  if (!facts.ok) throw new Error(`league rosters: player facts refused: ${facts.message}`);
  state = facts.state;
  // One pass over every club's players (the state is copied once, not once per player: a college league is ~14,000),
  // each on his own list (LR-01). In the offseason no practice squad exists (C5.6.1): one still named there counts
  // on the offseason roster.
  const offseason = world.week === 0;
  const signed = roster.signFreeAgentsInBulk(state, clubIds.map((clubId) => {
    const lists: Record<string, roster.ListKey> = {};
    for (const e of loop.rosterWithLists(world, clubId)) if (e.list !== loop.ACTIVE_LIST && !(offseason && e.list === roster.LIST.practiceSquad)) lists[String(e.personId)] = e.list as roster.ListKey;
    return { clubId, personIds: world.rosters.get(clubId) ?? [], lists };
  }), r);
  state = signed.state;
  const over: { clubId: number; rule: string; message: string }[] = signed.refused.map((x) => ({ clubId: x.clubId, rule: x.refusal.rule, message: x.refusal.message }));
  if (!offseason && over.length === 0) {
    const now = worldInstant(world);
    const deadline = roster.applyEvent(state, { type: 'roster_deadline', claimDeadline: { dayIndex: now.dayIndex, hour: now.hour + 1 } }, r);
    if (deadline.ok) {
      state = deadline.state;
      // The claim deadline passes with no cutdown claims left (the world's cut is long done), so the practice
      // squads open (C5.6.1 rule 4) and a squad signing can be filed.
      const after = roster.applyEvent(state, { type: 'advance_time', to: { dayIndex: now.dayIndex, hour: now.hour + 1 } }, r);
      if (after.ok) state = after.state;
    } else over.push({ clubId: 0, rule: deadline.rule, message: deadline.message });
  }
  return { state, rules: r, unsourced, over };
}

/** Writes the clubs a move touched back into the world's rosters with each player's list, in roster engine order (LR-01). */
export function writeBackRosters(world: LiveWorld, state: roster.LeagueRosters, clubIds: readonly number[]): void {
  for (const id of clubIds) {
    const club = state.clubs.find((c) => c.clubId === id);
    if (club) loop.setTeamRoster(world, id, club.entries.map((e) => ({ personId: e.personId, list: e.list })));
  }
}

/**
 * Old saves (before the world kept lists): the career's saved roster state still holds each player's list. Where the
 * world names no list for a club and the state's club holds exactly the world's players, its lists are written into
 * the world. Returns the clubs it wrote.
 */
export function listsFromSavedState(world: LiveWorld, state: roster.LeagueRosters): number[] {
  if (world.systemState.has(loop.ROSTER_LISTS_KEY)) return [];
  const wrote: number[] = [];
  for (const club of state.clubs) {
    if (!club.entries.some((e) => e.list !== roster.LIST.active)) continue;
    const ids = world.rosters.get(club.clubId) ?? [];
    const same = ids.length === club.entries.length && club.entries.every((e) => ids.includes(e.personId));
    if (!same) continue;
    writeBackRosters(world, state, [club.clubId]);
    wrote.push(club.clubId);
  }
  return wrote;
}

/** The clubs a transaction can change (its club, a trade partner). */
export function clubsOf(tx: roster.Transaction): number[] {
  return tx.type === 'trade' ? [tx.clubId, tx.otherClubId] : [tx.clubId];
}
