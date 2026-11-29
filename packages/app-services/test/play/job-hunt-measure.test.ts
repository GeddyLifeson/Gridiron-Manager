// Measurement (run with MEASURE_HUNT=1; skipped otherwise): how many first-job panels shortlist a brand-new coach in
// a full-size world after one season of history, with no contacts and with one graduate-assistant season on a staff.
import { describe, it } from 'vitest';
import type { PersonRecord } from '@gm/schema';
import { generation, loop, turnover } from '@gm/world';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { bindSystems } from '../../src/newgame/binding.ts';

const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });
const SIZE = (process.env.MEASURE_SIZE ?? 'full') as 'small' | 'standard' | 'full';

function world(): { w: loop.LiveWorld; b: ReturnType<typeof bindSystems> } {
  const app = appWorldContent();
  const setup = generation.createSetup({ seedHex: '00000000c0ffee02', size: SIZE, historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2025 });
  const w = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
  const b = bindSystems(w, { games: doubleGames });
  loop.runSeason(w, b.systems, b.schedule);
  return { w, b };
}

function measure(tied: boolean, min: number): Record<string, number> {
  const { w, b } = world();
  const model = [...w.people.values()][0]!;
  const id = Math.max(...w.people.keys()) + 1;
  const { playing: _p, coaching: _c, scouting: _s, ...rest } = model;
  const last = w.seasons.at(-1)!.seasonYear;
  const chair = turnover.firstJobChairs(w, 50).find((j) => w.staffSeasons.some((x) => x.seasonYear === last && x.teamId === j.teamId && x.headCoachId !== null))!;
  generation.placeUser(w, { ...rest, id, origin: 'user', provenance: null, externalRef: null, roles: ['coach'], name: { first: 'M', last: 'Easure', suffix: null, nickname: null }, traitBlock: { facets: {}, values: {}, goals: [], schemaVersion: 1, source: 'user' } } as PersonRecord,
    tied ? [{ kind: turnover.BACKGROUND_WORKED, seasonYear: last, teamId: chair.teamId }] : []);
  const held = turnover.openFirstJobs(w, min);
  for (const h of held) turnover.applyForJob(w, h.seatId);
  turnover.runJobHuntPass(w, b.binding);
  const out: Record<string, number> = { teams: w.teams.length, held: held.length };
  for (const a of turnover.userJobsOf(w).applications) out[a.stage] = (out[a.stage] ?? 0) + 1;
  return out;
}

describe.skipIf(!process.env.MEASURE_HUNT)('first-job shortlists in a full world', () => {
  it('counts', () => {
    for (const min of [3, 20]) for (const tied of [false, true]) console.log('MEASURE', SIZE, `min=${min}`, tied ? 'one GA season' : 'no contacts', JSON.stringify(measure(tied, min)));
  }, 3_000_000);
});
