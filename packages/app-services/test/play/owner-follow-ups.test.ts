// Owner office follow-ups (L5.1.2 season review, L5.1.3 comply, L5.1.4 asks): complying changes the depth chart
// and the staff, a granted ask opens real seats or raises the band, and the season review judges promises.
import { describe, expect, it } from 'vitest';
import { stream } from '@gm/engine-core';
import { bosses } from '@gm/career';
import type { loop } from '@gm/world';
import { recordOf } from '../../src/relationships/index.ts';
import { seatChart } from '../../src/play/team-depth.ts';
import {
  OWNER_OFFICE_KEY, askOptions, askOwner, openSeasonReview, ownerOfficeOf, ownerOfficeView, ownerWeek, respondToOwner, type OfficeRequest,
} from '../../src/play/owner-office.ts';

const COUNTS: [string, number][] = [
  ['QB', 3], ['RB', 4], ['FB', 1], ['WR', 6], ['TE', 3], ['OT', 4], ['IOL', 5], ['EDGE', 5], ['DT', 4], ['LB', 6], ['CB', 6], ['S', 3], ['K', 1], ['P', 1], ['LS', 1],
];
const USER = 9001, OWNER = 50, TEAM = 7, OTHER = 8, ASSISTANT = 30, POOL_COACH = 40;

function seat(id: number, catalogueId: string, positionId: string, rung: number, holder: number | null) {
  return {
    id, teamId: TEAM, catalogueId, positionId, rung, side: 'offense', positionGroup: 'QB', dutyIds: [], callsPlays: positionId === 'pos:head_coach',
    recruitsOffCampus: false, gamedaySeat: 'none', paid: 'salary', termLimitYears: null, reportsToJobId: null, holderPersonId: holder,
    namedDeputyPersonId: null, holderSince: holder === null ? null : { seasonYear: 2026, dayIndex: 1 }, vacantSince: holder === null ? { seasonYear: 2026, dayIndex: 1 } : null, holding: 'permanent',
  };
}

function world(): loop.LiveWorld {
  const people = new Map<number, unknown>();
  const roster: number[] = [];
  let id = 100;
  for (const [position, n] of COUNTS) {
    for (let i = 0; i < n; i++, id++) {
      roster.push(id);
      people.set(id, { id, name: { first: position, last: String(i + 1), suffix: null }, birthDate: { seasonYear: 2000 - i, dayIndex: 1 }, playing: { position, eligibility: { pro: { accruedSeasons: 10 - i } } }, traitBlock: { facets: {} } });
    }
  }
  people.set(OWNER, { traitBlock: { facets: { patience: 50 } } });
  people.set(ASSISTANT, { traitBlock: { facets: {} } });
  people.set(POOL_COACH, { traitBlock: { facets: {} } });
  const jobs = new Map<number, unknown>([
    [1, seat(1, 'job:pro.head_coach', 'pos:head_coach', 9, USER)],
    [2, seat(2, 'job:pro.coaching_assistant', 'pos:coaching_assistant', 2, ASSISTANT)],
    [3, seat(3, 'job:pro.assistant_position_coach', 'pos:assistant_position_coach', 4, null)],
  ]);
  return {
    people, rosters: new Map([[TEAM, roster]]), systemState: new Map<string, unknown>(), date: { seasonYear: 2026, dayIndex: 200 }, week: 18,
    seed: { hi: 0x3a5c7e9b, lo: 0x1d2f4608 }, jobs, userPersonId: USER,
    teams: [
      { id: TEAM, competitionId: 1, ownerPersonId: OWNER, athleticDirectorPersonId: null, presidentPersonId: null, resourceBand: 'low', facilities: {} },
      { id: OTHER, competitionId: 1, ownerPersonId: 70, athleticDirectorPersonId: null, presidentPersonId: null, resourceBand: 'middle', facilities: {} },
    ],
    competitions: [{ id: 1, level: 'pro', name: 'pro' }],
    pools: new Map([['coach_pool', [POOL_COACH]]]), status: new Map([[POOL_COACH, 'active']]), nextIds: { job: 10, person: 20000 },
    results: [
      { gameId: 1, seasonYear: 2026, week: 1, homeTeamId: TEAM, awayTeamId: OTHER, homePoints: 10, awayPoints: 24, kind: 'regular' },
      { gameId: 2, seasonYear: 2026, week: 2, homeTeamId: OTHER, awayTeamId: TEAM, homePoints: 17, awayPoints: 21, kind: 'regular' },
    ],
  } as unknown as loop.LiveWorld;
}

/** Puts a request of the given kind on the office (the boss's draw is tested in owner-office.test.ts). */
function withRequest(w: loop.LiveWorld, kind: bosses.InterferenceKind, subjectPersonId: number | null, spending = 0.5): void {
  const p = bosses.generateProfile(OWNER, 'owner', stream(w.seed, 'test.owner', [OWNER]));
  const req: OfficeRequest = { id: 99, bossPersonId: OWNER, teamId: TEAM, kind, interest: 'wins_now', date: w.date, weekIndex: 2026 * 53 + w.week, subjectPersonId };
  w.systemState.set(OWNER_OFFICE_KEY, { ...ownerOfficeOf(w), profiles: { [String(OWNER)]: { ...p, weights: { ...p.weights, spending } } }, request: req, nextId: 100 });
}

const listsOf = (w: loop.LiveWorld, who: number) => Object.entries(seatChart(w, TEAM).units).flatMap(([u, l]) => Object.entries(l).filter(([, ids]) => ids.includes(who)).map(([j, ids]) => ({ u, j, at: ids.indexOf(who) })));

describe('owner office follow-ups', () => {
  it('complying with "play this player" moves him to the top of his depth list; partly moves him up one', () => {
    const w = world();
    const qb3 = 102;
    const before = listsOf(w, qb3)[0]!;
    expect(before.at).toBeGreaterThan(0);
    withRequest(w, 'play_player', qb3);
    respondToOwner(w, 'comply_partly');
    const mid = listsOf(w, qb3).find((x) => x.u === before.u && x.j === before.j)!;
    expect(mid.at).toBe(before.at - 1);
    withRequest(w, 'play_player', qb3);
    respondToOwner(w, 'comply');
    expect(listsOf(w, qb3).find((x) => x.u === before.u && x.j === before.j)!.at).toBe(0);
    expect(ownerOfficeOf(w).history.filter((h) => h.kind === 'change' && h.key === 'depth_chart')).toHaveLength(2);
  });

  it('complying with "fire this assistant" vacates his seat and sends him to the coach pool; partly is a promise', () => {
    const w = world();
    withRequest(w, 'fire_staff', ASSISTANT);
    respondToOwner(w, 'comply_partly');
    expect((w.jobs.get(2) as { holderPersonId: number | null }).holderPersonId).toBe(ASSISTANT);
    expect(ownerOfficeOf(w).promises!.map((p) => p.kind)).toEqual(['fire_by_season_end']);
    withRequest(w, 'fire_staff', ASSISTANT);
    respondToOwner(w, 'comply');
    const j = w.jobs.get(2) as { holderPersonId: number | null; vacantSince: unknown };
    expect(j.holderPersonId).toBeNull();
    expect(j.vacantSince).toEqual(w.date);
    expect(w.pools.get('coach_pool')).toContain(ASSISTANT);
  });

  it('complying with "hire this coach" seats the named coach in the best open seat and takes him out of the pool', () => {
    const w = world();
    withRequest(w, 'hire_staff', POOL_COACH);
    respondToOwner(w, 'comply');
    expect((w.jobs.get(3) as { holderPersonId: number | null }).holderPersonId).toBe(POOL_COACH);
    expect(w.pools.get('coach_pool')).not.toContain(POOL_COACH);
  });

  it('the boss names a backup on the chart for "play this player" and a pool coach for "hire"', () => {
    const w = world();
    const p = bosses.generateProfile(OWNER, 'owner', stream(w.seed, 'test.owner', [OWNER]));
    w.systemState.set(OWNER_OFFICE_KEY, { ...ownerOfficeOf(w), profiles: { [String(OWNER)]: { ...p, weights: { ...p.weights, involvement: 1 } } } });
    const named = new Map<string, number | null>();
    for (let i = 0; i < 60 && named.size < 6; i++) {
      ownerWeek(w);
      const r = ownerOfficeOf(w).request;
      if (r) { named.set(r.kind, r.subjectPersonId); respondToOwner(w, 'refuse_with_reasons'); }
      (w as unknown as { week: number }).week += 1;
    }
    if (named.has('hire_staff')) expect(named.get('hire_staff')).toBe(POOL_COACH);
    expect(named.size).toBeGreaterThan(0);
  });

  it('an ask needs an open meeting; a granted staff slot opens a real seat and its cost is the seat\'s pay', () => {
    const w = world();
    expect(() => askOwner(w, 'staff_slot')).toThrow(/no meeting/);
    expect(openSeasonReview(w)).toBe(true);
    const opts = askOptions(w, TEAM);
    expect(opts.find((o) => o.item === 'staff_slot')!.available).toBe(true);
    expect(opts.find((o) => o.item === 'staff_slot')!.costCents).toBeGreaterThan(0); // money seatPay, sourced pay band
    // A boss who spends freely: grant chance at the cap.
    const s = ownerOfficeOf(w);
    const p = s.profiles[String(OWNER)]!;
    w.systemState.set(OWNER_OFFICE_KEY, { ...s, profiles: { [String(OWNER)]: { ...p, weights: { ...p.weights, spending: 1 } } } });
    const seatsBefore = w.jobs.size;
    const r = askOwner(w, 'staff_slot');
    if (r.outcome === 'yes' || r.outcome === 'yes_with_condition') {
      expect(w.jobs.size).toBe(seatsBefore + 1);
      expect(r.changed.jobIds).toHaveLength(1);
      expect((w.jobs.get(r.changed.jobIds[0]!) as { holderPersonId: number | null }).holderPersonId).toBeNull();
      expect(ownerOfficeOf(w).grants).toHaveLength(1);
    } else {
      expect(w.jobs.size).toBe(seatsBefore);
    }
    expect(() => askOwner(w, 'staff_slot')).toThrow(/already made/);
    expect(ownerOfficeView(w)!.meeting!.ask!.item).toBe('staff_slot');
  });

  it('a granted staff budget raises the band and opens the seats the band fills', () => {
    let granted = 0;
    for (let k = 0; k < 6; k++) {
      const w = world();
      (w as unknown as { date: { dayIndex: number } }).date.dayIndex += k * 400;
      openSeasonReview(w);
      const s = ownerOfficeOf(w);
      const p = s.profiles[String(OWNER)]!;
      w.systemState.set(OWNER_OFFICE_KEY, { ...s, profiles: { [String(OWNER)]: { ...p, weights: { ...p.weights, spending: 1 } } } });
      const want = askOptions(w, TEAM).find((o) => o.item === 'staff_budget')!;
      expect(want.band).toBe('middle');
      const r = askOwner(w, 'staff_budget');
      if (r.outcome === 'yes' || r.outcome === 'yes_with_condition') {
        granted++;
        expect(w.teams.find((t) => t.id === TEAM)!.resourceBand).toBe('middle');
        expect(r.changed.jobIds.length).toBe(want.seats);
      } else {
        expect(w.teams.find((t) => t.id === TEAM)!.resourceBand).toBe('low');
      }
    }
    expect(granted).toBeGreaterThan(0);
  });

  it('the season review opens once a season with a season item, and judges the promises due', () => {
    const w = world();
    withRequest(w, 'keep_veteran', 100);
    respondToOwner(w, 'comply');
    withRequest(w, 'fire_staff', ASSISTANT);
    respondToOwner(w, 'comply_partly');
    // The veteran leaves the roster: that promise breaks; the assistant is still on staff: that one breaks too.
    w.rosters.set(TEAM, w.rosters.get(TEAM)!.filter((x) => x !== 100));
    expect(openSeasonReview(w)).toBe(true);
    expect(openSeasonReview(w)).toBe(false);
    const s = ownerOfficeOf(w);
    expect(s.meeting!.review).toBe(true);
    expect(s.meeting!.items[0]!.kind).toBe('season');
    expect(s.promises!.map((p) => p.status)).toEqual(['broken', 'broken']);
    expect(recordOf(w, OWNER, USER)!.trust).toBeLessThan(50);
    const v = ownerOfficeView(w)!;
    expect(v.meeting!.review).toBe(true);
    expect(v.seasonRequests.filter((h) => h.kind === 'response').length).toBe(2);
  });

  it('a kept promise raises his trust', () => {
    const w = world();
    withRequest(w, 'keep_veteran', 100);
    respondToOwner(w, 'comply');
    const before = recordOf(w, OWNER, USER)!.trust;
    openSeasonReview(w);
    expect(ownerOfficeOf(w).promises![0]!.status).toBe('kept');
    expect(recordOf(w, OWNER, USER)!.trust).toBeGreaterThan(before);
  });
});
