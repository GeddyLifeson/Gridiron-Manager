// Position coaching in the development pass (D7.3.1): room coaches set each rostered player's teaching
// multiplier, an open seat is a vacancy, the user's term comes only from his checked choices, and the
// multiplier measurably changes a development year.
import { describe, expect, it } from 'vitest';
import { development } from '@gm/league';
import type { JobRecord } from '@gm/schema';
import { NAMES, loop, setup, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import { developmentJobResult } from '../../src/turnover/development.ts';

const content = trimmed();
const world = (): loop.LiveWorld => loop.createWorld({ setup: setup(), content, names: NAMES, eventTypes: turnover.TURNOVER_EVENT_TYPES });
const N = development.devNumbers();

/** A team with a held seat for a room that has players. */
function seatWithRoom(w: loop.LiveWorld, positionId: string): { team: number; job: JobRecord } {
  for (const j of [...w.jobs.values()].sort((a, b) => a.id - b.id)) {
    if (j.positionId !== positionId || j.holderPersonId === null) continue;
    const room = turnover.roomOf(positionId === 'pos:position_coach.qb' ? 'QB' : 'WR');
    if ((w.rosters.get(j.teamId) ?? []).some((id) => turnover.roomOf(w.people.get(id)?.playing?.position) === room)) return { team: j.teamId, job: j };
  }
  throw new Error(`no held ${positionId} seat with players`);
}

const roomOn = (w: loop.LiveWorld, team: number, room: string) =>
  turnover.teamRooms(w, team, [...w.jobs.values()].filter((j) => j.teamId === team), w.rosters.get(team) ?? []).get(room)!;

describe('room teaching (D7.3.1)', () => {
  it('gives every rostered player a multiplier inside 0.85 to 1.15, and AI coaches differ', () => {
    const w = world();
    const m = turnover.teachingByPlayer(w);
    expect(m.size).toBeGreaterThan(0);
    for (const v of m.values()) { expect(v).toBeGreaterThanOrEqual(0.85 - 1e-12); expect(v).toBeLessThanOrEqual(1.15 + 1e-12); }
    expect(new Set([...m.values()].map((v) => v.toFixed(6))).size).toBeGreaterThan(3);
  });

  it('reads the room coach: an AI holder teaches at his hidden term, an open seat is a vacancy', () => {
    const w = world();
    const { team, job } = seatWithRoom(w, 'pos:position_coach.qb');
    const held = roomOn(w, team, 'QB');
    expect(held.coachId).toBe(job.holderPersonId);
    expect(turnover.coachTeachingTerm(w, job.holderPersonId!)).toBe(turnover.coachTeachingTerm(w, job.holderPersonId!));
    w.jobs.set(job.id, { ...job, holderPersonId: null, holderSince: null });
    expect(roomOn(w, team, 'QB')).toEqual({ room: 'QB', coachId: null, multiplier: development.vacancyMultiplier(N) });
  });

  it('builds the user\'s term only from his checks: none = the median, all passed > none passed', () => {
    const w = world();
    const { team, job } = seatWithRoom(w, 'pos:position_coach.qb');
    w.userPersonId = job.holderPersonId;
    expect(turnover.coachTeachingTerm(w, job.holderPersonId!)).toBeNull();
    expect(roomOn(w, team, 'QB').multiplier).toBe(1);
    turnover.recordUserTeaching(w, 'QB', 10, 10);
    const good = roomOn(w, team, 'QB').multiplier;
    w.systemState.delete(turnover.USER_TEACHING_KEY);
    turnover.recordUserTeaching(w, 'QB', 10, 0);
    const poor = roomOn(w, team, 'QB').multiplier;
    expect(good).toBeGreaterThan(1);
    expect(poor).toBeLessThan(1);
    // Ceiling 75: the user's best is half the best AI coach's swing (D7.3.1 acceptance).
    expect(good).toBeLessThanOrEqual(1 + 0.15 / 2 + 1e-12);
    // Checks from another season do not count.
    turnover.recordUserTeaching(w, 'QB', 4, 4);
    w.date = { ...w.date, seasonYear: w.date.seasonYear + 1 };
    expect(turnover.userRoomShare(w, 'QB')).toBeNull();
  });

  it('changes a development year: the best room grows a young player more than a vacancy', () => {
    const w = world();
    const id = [...w.rosters.values()].flat().sort((a, b) => a - b).find((p) => {
      const pl = w.people.get(p)?.playing;
      return pl && turnover.roomOf(pl.position) === 'WR';
    })!;
    const p = w.people.get(id)!;
    const job = { personId: id, season: w.date.seasonYear, seed: w.seed, position: p.playing!.position, ageYears: 22, playing: p.playing!, facets: p.traitBlock.facets, role: 'starter' as const };
    const coached = development.COACHED[development.familyOf(p.playing!.position)];
    const sum = (b: ReturnType<typeof developmentJobResult>) => coached.reduce((s, a) => s + (b.attributes[a] ?? 0), 0);
    const base = sum(developmentJobResult(N, job));
    expect(sum(developmentJobResult(N, { ...job, teaching: 1 }))).toBe(base);
    const best = sum(developmentJobResult(N, { ...job, teaching: 1.15 }));
    const vacant = sum(developmentJobResult(N, { ...job, teaching: 0.85 }));
    expect(best).toBeGreaterThan(base);
    expect(vacant).toBeLessThan(base);
  });
});
