// Put the new coach into the career world as one more person with a past (X10.4.2), and open his first job by fit.
//
// Marlon 2026-11-29 12:27/12:29 UTC: start at the lowest play-calling seat at the lowest level, hired because he
// matches, not because the game needs someone to start. Real first coaching jobs come through who knows you
// (facts/first-hire.json F-first-hire-0001, -0002): the coaches a young coach played for and the staffs he worked on.
// So his creation choices become background facts on real team-seasons of the history run:
//
// - every written seat on an in-league staff (E1.2.2) is a season 'worked' on that team;
// - his playing level (E1.2.1) is college seasons on a team of that level that fielded a roster that season (small
//   college: the lowest college competition; major college and pro: the top one), the rule set's seasons of
//   competition ending the year college ends (E1.5.1 ageBase), then pro seasons on a pro team;
// - a degree is a plain fact with no team.
//
// `generation.placeUser` logs them; the world's hiring views read them as ties (world turnover/user-ties.ts). Then
// `turnover.openFirstJobs` holds the lowest play-calling chairs for him, staffs he knows first.
import * as engineCore from '@gm/engine-core';
import type * as career from '@gm/career';
import type { PersonRecord } from '@gm/schema';
import { generation, loop, turnover } from '@gm/world';

/** Inputs the background needs beyond the coach: the college rule set's seasons of competition, the college end age. */
export interface BackgroundRules {
  readonly seasonsOfCompetition: number;
  readonly ageBase: number;
}

const COLLEGE_PLAYING: ReadonlySet<string> = new Set(['small_college', 'major_college', 'pro_short', 'pro_long']);

/** College competitions from the lowest up (world's own structure: competitionsLowestFirst), college teams only. */
function collegeCompetitions(w: loop.LiveWorld): number[] {
  return turnover.competitionsLowestFirst(w).filter((id) => {
    const c = w.competitions.find((x) => x.id === id)!;
    return c.teamIds.some((t) => turnover.levelOfTeam(w, t) === 'college');
  });
}

/** One team of the competition that fielded a roster in every one of `years`, drawn from the stream; null when none did. */
function drawTeam(w: loop.LiveWorld, teamIds: readonly number[], years: readonly number[], rng: { uniform(): number }): number | null {
  const ok = [...teamIds].sort((a, b) => a - b).filter((t) => years.every((y) => w.rosterSeasons.has(`${y}:${t}`)));
  return ok.length === 0 ? null : ok[Math.min(ok.length - 1, Math.floor(rng.uniform() * ok.length))]!;
}

/**
 * His background facts from the created coach. Pure: same world, coach and seed, same facts. Seasons before the
 * world's first season (or with no team that played then) are kept as plain facts with no team.
 */
export function userBackground(w: loop.LiveWorld, coach: career.coach.CreatedCoach, seedHex: string, rules: BackgroundRules): generation.BackgroundFact[] {
  const out: generation.BackgroundFact[] = [];
  const rng = engineCore.stream(engineCore.seedFromHex(seedHex), 'career.user_background', [coach.seed]);
  const collegeEnd = coach.birthDate.seasonYear + rules.ageBase;
  const p = coach.playing;
  if (COLLEGE_PLAYING.has(p.level)) {
    const comps = collegeCompetitions(w);
    const compId = p.level === 'small_college' ? comps[0] : comps[comps.length - 1];
    const years = Array.from({ length: rules.seasonsOfCompetition }, (_, i) => collegeEnd - rules.seasonsOfCompetition + i);
    const comp = w.competitions.find((c) => c.id === compId);
    const team = comp ? drawTeam(w, comp.teamIds, years, rng) : null;
    for (const y of years) out.push({ kind: turnover.BACKGROUND_PLAYED, seasonYear: y, teamId: team });
    if (p.proSeasons > 0) {
      const proYears = Array.from({ length: p.proSeasons }, (_, i) => collegeEnd + i);
      const proTeams = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').map((t) => t.id);
      const proTeam = drawTeam(w, proTeams, proYears, rng);
      for (const y of proYears) out.push({ kind: turnover.BACKGROUND_PLAYED, seasonYear: y, teamId: proTeam });
    }
  }
  if (coach.education.degree !== 'none') out.push({ kind: 'studied', seasonYear: collegeEnd, teamId: null });
  for (const s of coach.seats) out.push({ kind: turnover.BACKGROUND_WORKED, seasonYear: s.seasonYear, teamId: s.teamId });
  return out;
}

/** The world's person record of the created coach (origin user, trait block of the user: X1.1.1, P3.2.2). */
export function userPersonRecord(coach: career.coach.CreatedCoach): PersonRecord {
  return {
    id: coach.personId, origin: 'user', externalRef: null, provenance: null,
    name: { first: coach.name.first, last: coach.name.last, suffix: null, nickname: null },
    birthDate: coach.birthDate, hometown: null, appearanceSeed: coach.appearanceSeed, roles: ['coach'], agentId: null, diedYear: null,
    coaching: { ...coach.coaching, historyFacts: coach.coaching.historyFacts.map((f) => ({ ...f })) } as PersonRecord['coaching'],
    ...(coach.homeRegion !== null ? { life: { householdId: null, homeRegion: coach.homeRegion } } : {}),
    history: { honourEventIds: [] },
    traitBlock: { facets: {}, values: {}, goals: [], schemaVersion: 1, source: 'user' },
  } as PersonRecord;
}

export interface PlacedUser {
  readonly background: readonly generation.BackgroundFact[];
  /** Chairs held for his first job; empty when his choices named a first job (E1.6.2). */
  readonly held: readonly { readonly seatId: number; readonly teamId: number }[];
  /** The chair he was seated in when his choices named a first job (E1.6.2); null when he starts unhired. */
  readonly seatedSeatId: number | null;
}

/**
 * Place the created coach in the career world, then seat him in the job his choices named (E1.6.2), or else open
 * and hold his first-job chairs. Changes the world in place; call once per career world.
 */
export function placeCareerUser(w: loop.LiveWorld, coach: career.coach.CreatedCoach, seedHex: string, rules: BackgroundRules): PlacedUser {
  const background = userBackground(w, coach, seedHex, rules);
  generation.placeUser(w, userPersonRecord(coach), background);
  w.nextIds['person'] = Math.max(w.nextIds['person'] ?? 0, coach.personId + 1);
  if (coach.firstJob !== null) {
    // A named first job (coordinator or head coach of a chosen team, E1.6.2) seats him in that chair now.
    const chair: turnover.NamedChair = coach.start === 'head_coach' ? { kind: 'head_coach' } : { kind: 'coordinator', side: coach.coaching.side };
    const seated = turnover.seatNamedFirstJob(w, coach.firstJob.teamId, chair);
    return { background, held: [], seatedSeatId: seated.seatId };
  }
  const held = turnover.openFirstJobs(w).map((h) => ({ seatId: h.seatId, teamId: h.teamId }));
  return { background, held, seatedSeatId: null };
}
