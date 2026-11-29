// The generated world's raw content (CR-G81-1): the G-11 world data (pro league, colleges, reference
// locations, blocked terms) and the G-18 name tables with their pure helpers. @gm/world binds these to
// `WorldContent` with `generation.defaultContent(RAW_WORLD_CONTENT, ...)`. Every name and place in them is
// fictional; the blocked-terms list and the real-name guard keep real teams and people out (A6).
// Plain JSON imports and a pure helper file, so the browser app can load the same content as the tools.
import proLeague from '../../data/world/pro-league.json' with { type: 'json' };
import college from '../../data/world/college.json' with { type: 'json' };
import locations from '../../data/world/reference-locations.json' with { type: 'json' };
import blocked from '../../data/world/blocked-terms.json' with { type: 'json' };
import firstNames from '../../data/names/first-names.json' with { type: 'json' };
import surnames from '../../data/names/surnames.json' with { type: 'json' };
import guard from '../../data/names/real-name-guard.json' with { type: 'json' };
import hometowns from '../../data/names/hometowns.json' with { type: 'json' };
import metroAreasJson from '../../data/world/metro-areas.json' with { type: 'json' };
import * as namesLib from '../../data/names/lib.ts';
import injuryCatalogue from '../../data/injuries/catalogue.json' with { type: 'json' };

export { namesLib };

/** The same shape as @gm/world `generation.RawContent` (written structurally: football-content may not import world). */
export const RAW_WORLD_CONTENT = {
  proLeague, college, locations, blocked, firstNames, surnames, guard, hometowns, lib: namesLib,
} as const;

/** Metropolitan area (OMB MSA code, July 2023) of a world site, keyed by its `latitude,longitude` to 4 decimals (F-draft-circuit-0008). */
export interface MetroAreas {
  readonly metros: Readonly<Record<string, string>>;
  readonly places: Readonly<Record<string, string | null>>;
  readonly sites: Readonly<Record<string, string | null>>;
  /** Hometown ("City, ST", names/hometowns.json) to its metro; null outside any metro or where the three reads disagree. */
  readonly towns: Readonly<Record<string, string | null>>;
  /** Towns with no metro read: no point, or the three reads disagree. */
  readonly unresolvedTowns: readonly string[];
}
export const metroAreas: MetroAreas = metroAreasJson;

/** The metro a hometown ("City, ST") stands in, or null (not in a metro, not resolved, or not a shipped town). */
export function metroOfTown(town: string): string | null {
  return metroAreas.towns[town] ?? null;
}

/** The coordinate key `metroAreas.places` uses. */
export function metroPlaceKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
}

// The G-32 crisis catalogue and act set (L9.1.1, L9.2, L9.3.1): data rows with fact ids, read by the
// career crisis engine (`@gm/career` crisis) in a live career.
import crisisCatalogue from '../../data/crises/catalogue.json' with { type: 'json' };
import crisisActs from '../../data/crises/acts.json' with { type: 'json' };
export const CRISIS_CONTENT = { catalogue: crisisCatalogue, acts: crisisActs } as const;
/**
 * D11.2.1 injury catalogue rows (data/injuries/catalogue.json, each row citing its fact rows): the world's
 * health step reads them through league `medical.catalogueFrom` (written structurally: no league import here).
 */
export const INJURY_CATALOGUE_ROWS: readonly unknown[] = injuryCatalogue.rows;
// The English templates for the crisis catalogue and its acts (titles, stage lines, act labels): the room panels
// show a crisis and the acts it offers in these words.
import crisisTextEn from '../../data/templates/en/crisis.json' with { type: 'json' };
import actsTextEn from '../../data/templates/en/acts.json' with { type: 'json' };
export const CRISIS_TEXT_EN = { crisis: crisisTextEn, acts: actsTextEn } as const;
