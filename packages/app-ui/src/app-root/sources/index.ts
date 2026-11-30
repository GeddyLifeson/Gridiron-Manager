// Route sources of the career root, one file per hub (unstarted-work items 2a to 2d), so the hubs never
// edit CareerRoot.tsx together. Each hub adds its spread here; the career root spreads the result into
// `buildRoutes` (one line, through the exports integrator).
import type { RouteSources } from '../../routes.ts';
import { leagueSources, type HubSourceInput } from './league.ts';
import { footballSources, playDesignerSource, type FootballHubInput } from './football.ts';
import { scoutingSources } from './scouting.ts';
import { careerScreens, interviewRoom } from '@gm/app-services';
import { applyIntent, careerSources, interviewSources, notebookSource } from './career.ts';

export { leagueSources, legendsQuery, type HubSourceInput } from './league.ts';
export { scoutingSources, scoutingView } from './scouting.ts';
export { footballSources, playDesignerSource, gameplanCommand, type FootballHubInput, type FootballSourceOptions, type FootballSources } from './football.ts';
export { sourceTextIds } from './text.ts';
export { weekSources } from './week.ts';
export { filmSources, statisticsSources, librarySource, type FilmView } from './film.ts';
export { staffWorkSource, type StaffWorkSource } from './staff-work.ts';

export function hubSources(input: HubSourceInput & FootballHubInput): Partial<RouteSources> {
  return {
    ...leagueSources(input),
    ...(input.football ? footballSources(input.football, { onChange: input.changed, print: input.print }) : {}),
    ...(input.designer ? playDesignerSource(input.designer, input.changed) : {}),
    ...scoutingSources(input.season),
    ...coachSources(input),
  };
}

/**
 * The coach's own screens (career, job market, contract, record, money, life, the Office list and the notebook)
 * over the generated world he plays in. A quick start has no world, so these stay unmounted there.
 */
export function coachSources(
  input: HubSourceInput & FootballHubInput,
  makeHost: (w: NonNullable<HubSourceInput['world']>) => careerScreens.CareerHost = careerScreens.careerHost,
  makeHiring: (w: NonNullable<HubSourceInput['world']>) => interviewRoom.HiringHost | null = (w) => interviewRoom.hiringHost(w),
  makeSit: (w: NonNullable<HubSourceInput['world']>) => interviewRoom.SitHost | null = (w) => interviewRoom.sitHost(w),
): Partial<RouteSources> {
  const world = input.world;
  if (!world || world.userPersonId === null) return {};
  const host = makeHost(world);
  const notebook = notebookSource(host, { ...(input.changed ? { redraw: input.changed } : {}) });
  const sit = makeSit(world);
  return {
    ...careerSources(host, input.changed, applyIntent(sit, input.changed, input.jobHunt, host), input.jobHunt?.hunting), ...(notebook ? { notebook } : {}),
    ...interviewSources({ hire: makeHiring(world), sit }, input.changed),
  };
}

