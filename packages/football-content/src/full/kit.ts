// Authoring helpers for the full content set. Same shapes and conventions as the starter set (WP-15): authored
// lateral values are right-positive, depth is yards past the line, backs are negative, `toAssignment` flips once.
import { FORMATIONS as STARTER_FORMATIONS } from '../starter/index.ts';
import { act, all, clause, cut, not, settle, test, through } from '../starter/build.ts';
import type { Basis, FormationDef, Slot } from '../starter/types.ts';
import { FULL_FORMATIONS } from './formations.ts';

export { act, clause, cut, not, settle, test, through };
export type { Basis, Slot };

export const ALL_FORMATIONS: readonly FormationDef[] = [...STARTER_FORMATIONS, ...FULL_FORMATIONS];
export const FORMATION_BY_ID: ReadonlyMap<string, FormationDef> = new Map(ALL_FORMATIONS.map((f) => [f.id, f]));

export type Rest = Omit<Slot, 'role' | 'at' | 'onLine'> & { at?: Slot['at'] };

/** A slot placed where the formation puts the role. */
export function slot(fid: string, role: string, rest: Rest): Slot {
  const f = FORMATION_BY_ID.get(fid);
  if (f === undefined) throw new Error(`unknown formation ${fid}`);
  const p = f.players.find((x) => x.role === role);
  if (p === undefined) throw new Error(`formation ${fid} has no ${role}`);
  return { ...rest, role, at: rest.at ?? [p.px, p.py], onLine: p.onLine, stance: rest.stance ?? (role === 'Q' ? (f.shotgun ? 'shotgun' : 'underCenter') : p.onLine ? 'threePoint' : 'twoPoint') };
}

export const OL = ['LT', 'LG', 'C', 'RG', 'RT'] as const;
export type OLRole = (typeof OL)[number];
/** The neighbour to the right of each lineman (play side when the play goes right). */
export const RIGHT_OF: Readonly<Record<string, string>> = { LT: 'LG', LG: 'C', C: 'RG', RG: 'RT', RT: 'Y' };

/** Claims every play shares. */
export const DESIGN_VALUES: Basis = { claim: 'Splits, backfield depths and path end points that no source states are design values', status: 'Assumption', sources: [] };
export const ROUTE_DEPTH: Basis = { claim: 'A route is a stem and a break described by depth and angle; the tree numbers are labels (odd out, even in is the common default, not universal)', status: 'Verified', sources: ['bowen-route-tree', 'haddad-routes', 'campbell-routes', 'lieberman'] };
/** Quick game from the gun: one step (or a hip turn) and throw; three steps is the under-centre drop. */
export const QUICK_GUN_DROP: Basis = { claim: 'Quick-game concepts from the gun take a one-step drop (or a hip turn and throw); the three-step drop is from under centre', status: 'Verified', sources: ['klatt-quickgame', 'haddad-quickfootwork', 'pff-dropdepth', 'kratzer-quickgame'] };
export const ZONE_RULE: Basis = { claim: 'Zone rule: a covered lineman blocks the man on him, an uncovered one works with a neighbour to the linebacker', status: 'Verified', sources: ['gibbs-zone', 'hovorka-iz', 'hk-iz'] };
export const NUMBERED_FROM_SIDELINE: Basis = { claim: 'Receivers are numbered 1, 2, 3 from the sideline in', status: 'Verified', sources: ['campbell-routes', 'haddad-routes', 'drinkall', 'lieberman'] };

/** Pass protection for a dropback: the line sets, the back stays in or releases as the play says. */
export const protect = (concept: string): Rest => ({ behavior: 'passSet', params: { type: 'full' }, concept, technique: { passSet: 'setBase' }, gaze: 'key', rules: [clause('Set and block the man on me; pick up the nearest rusher who comes free', test('defenderOn', { where: 'me' }), [act('passSet', { type: 'full' })])] });

/** A route slot: path from the formation spot, read by the quarterback. */
export const route = (concept: string, path: Slot['path'], extra: Partial<Rest> = {}): Rest => ({ behavior: 'route', path, concept, keys: ['qb'], gaze: 'quarterback', ...extra });

/** F5 check release: the back's check count and release window, seconds after the snap (design values, Assumption). */
export const CHECK_RELEASE_S = 1.0;
export const CHECK_RELEASE_UNTIL_S = 1.8;
export const CHECK_RELEASE: Basis = { claim: 'If none of the back\'s reads comes he releases into a route', status: 'Verified', sources: ['coachj-half-slide', 'haddad-protections', 'byrne-jet'] };
export const CHECK_RELEASE_TIMING: Basis = { claim: 'The back checks for a rusher for about a second and releases to the flat on his own side, caught at or just behind the line; the count and the landmark are design values', status: 'Assumption', sources: [] };

/**
 * A back on a check release (F5): he sets and blocks the first rusher who shows on his side; when none has come by
 * the check count he releases to the flat on his own side as the quarterback's checkdown. A man still needed in
 * protection after the window stays in.
 */
export function checkRelease(fid: string, concept: string): Slot {
  const back = FORMATION_BY_ID.get(fid)?.players.find((x) => x.role === 'R');
  const s = back !== undefined && back.py < 0 ? -1 : 1;
  return slot(fid, 'R', {
    behavior: 'passSet', params: { type: 'back', job: 'checkRelease' }, concept,
    path: [through(-3.5, s * 4.5), settle(-1, s * 8.5)],
    rules: [
      clause('Block the first rusher who shows outside the tackles', test('rushersVsBlockers', { side: 'mine' }), [act('block', { target: 'nearestRusher', type: 'base' })]),
      clause('Nobody came by the check count: release to the flat', all(test('timeGt', { s: CHECK_RELEASE_S }), not(test('timeGt', { s: CHECK_RELEASE_UNTIL_S })), not(test('rushersVsBlockers', { side: 'mine' })), not(test('ballThrown'))),
        [act('switchBehavior', { to: 'route' }), act('runPath')]),
    ],
  });
}
