// Camp and preseason injuries in the world (D11.1.1). The world plays no camp practices, so the injuries that real
// clubs carry into week 1 (hurt in camp, preseason games or the late offseason) would be missing: about 6.5
// episodes and 68 games lost per club season (scripts/research/nflverse-camp-age.py). Before a season's first
// games, `campDraw` opens them for each pro club: a Poisson count (camp.perClub), each on a player of the club's
// roster, with a weeks-out length (camp.weeks.N) and a region (camp.region.<r>) drawn from the real week-1
// episodes. The case is held out for those weeks (InjuryEvent.recoveryDays), dated three days before the first
// game day, so the game port's out list (gameday outThisWeek) keeps the player off the field from week 0.
// College clubs draw none: no public week-1 injury data was found for them (owed, research/injury-spread).
import { dExp } from '@gm/engine-core';
import { medical } from '@gm/league';
import { isActive, type StepContext } from '../loop/index.ts';
import { HEALTH_KEY, diagnosisOf, dayOf, healthOf, staff, toughness, type HealthBinding, type HealthState } from './binding.ts';
import { PARAMS, param } from './params.ts';

const STREAM_CAMP = 'injury';
/** Days before the first game day that a camp injury is dated (inside the last preseason week). */
const DAYS_BEFORE = 3;

function table(prefix: string): readonly (readonly [string, number])[] {
  return PARAMS.params.filter((p) => p.name.startsWith(`world.health.${prefix}`)).map((p) => [p.name.slice(`world.health.${prefix}`.length), p.value] as const);
}

function pick(rows: readonly (readonly [string, number])[], u: number): string {
  const total = rows.reduce((s, [, v]) => s + v, 0);
  let acc = 0;
  for (const [k, v] of rows) { acc += v / total; if (u < acc) return k; }
  return rows[rows.length - 1]![0];
}

function longShare(region: string): number {
  try { return param(`long.${region}`); } catch { return 0; }
}

function poisson(mean: number, uniform: () => number): number {
  // Knuth: exact for the small means used here.
  const l = dExp(-mean);
  let k = 0, p = uniform();
  while (p > l) { k++; p *= uniform(); }
  return k;
}

/**
 * The games step's before-games hook: on week 0 of a season, once per season, opens every pro club's camp
 * injuries as health cases. Does nothing in other weeks or when the season's draw is done.
 */
export function campDraw(b: HealthBinding): (ctx: StepContext) => void {
  const weeks = table('camp.weeks.');
  const regions = table('camp.region.');
  return (ctx) => {
    const { world } = ctx;
    if (world.week !== 0) return;
    const prev = healthOf(world);
    if (prev.campSeason === world.date.seasonYear) return;
    const day = dayOf(world.date) - DAYS_BEFORE;
    const outNow = new Set(prev.cases.filter((c) => c.status === 'active').map((c) => c.personId));
    const cases: medical.MedicalCase[] = [...prev.cases];
    let nextCaseId = prev.nextCaseId, opened = 0;
    const streams: medical.StreamFor = (scope) => ctx.open(STREAM_CAMP, ['camp', ...scope]);
    for (const t of [...world.teams].sort((x, y) => x.id - y.id)) {
      if (!isActive(world, t.id)) continue;
      // camp.perClub.<level>: college is 0 until a source is found.
      const mean = param(`camp.perClub.${b.levelOfTeam(world, t.id)}`);
      if (mean <= 0) continue;
      const s = ctx.open(STREAM_CAMP, ['camp', t.id]);
      const pool = [...(world.rosters.get(t.id) ?? [])].filter((id) => world.people.has(id) && world.status.get(id) === 'active' && !outNow.has(id)).sort((x, y) => x - y);
      const n = Math.min(pool.length, poisson(mean, () => s.uniform()));
      for (let i = 0; i < n; i++) {
        const personId = pool.splice(Math.floor(s.uniform() * pool.length), 1)[0]!;
        const w = Number(pick(weeks, s.uniform()));
        const region = pick(regions, s.uniform());
        // A long camp injury (10+ weeks) takes the region's long band of the severity seed (the severe row where one
        // exists: ACL tear, Achilles rupture, Lisfranc); a shorter one stays below it.
        const ls = longShare(region), u = s.uniform();
        const { typeId, grade } = diagnosisOf(b.catalogue, region, w >= 10 ? 1 - ls + u * ls * 0.999 : u * (1 - ls));
        const ev: medical.InjuryEvent = {
          injuryId: nextCaseId, personId, teamId: t.id, typeId, grade, day, mechanism: 'camp',
          // Held out through the drawn number of weeks: back for the game of week w (week 0 is the first game).
          recoveryDays: 7 * w + DAYS_BEFORE - 1, fromPlayingThrough: false, hideable: false,
        };
        const c = medical.openCase(ev, {
          catalogue: b.catalogue, staff: staff(world, t.id), rules: b.rules(b.levelOfTeam(world, t.id)), toughness: toughness(world.people.get(personId)!),
          priorConcussionDays: [], evaluationMissed: false,
        }, streams);
        nextCaseId++;
        if (!c) continue;
        cases.push(c);
        outNow.add(personId);
        opened++;
      }
    }
    const state: HealthState = { ...prev, cases: cases.sort((x, y) => x.id - y.id), nextCaseId, opened: prev.opened + opened, campSeason: world.date.seasonYear };
    world.systemState.set(HEALTH_KEY, state);

  };
}
