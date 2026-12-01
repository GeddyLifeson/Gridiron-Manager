// Roster lists kept in the world (LR-01, world loop roster-lists RL-01/RL-02) and the 90-man offseason roster
// (C5.1.1): a practice squad signing stands on the practice squad, not on the 53, through the world, the next
// read of the league's rosters, the roster screen's table, a new league year and an older save.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, turnover } from '@gm/world';
import { roster } from '@gm/league';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { leagueRostersFromWorld, listsFromSavedState, playerFactsOf, writeBackRosters } from '../../src/play/league-rosters.ts';
import { activeListKey, liveWorldTables, rosterLimits, worldRosterLimits } from '../../src/play/team-world.ts';
import { ruleSetOf } from '../../src/play/team-cap.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
const PRO_RULES = JSON.parse(readFileSync(join(ROOT, 'packages', 'rules-data', 'data', 'league', 'proleague_2026.json'), 'utf8')) as { values: { key: string; value: unknown }[] };

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

type Slot = { teamId: number; personId: number; list: string };

describe('roster lists in the world', () => {
  it('keeps a practice squad signing off the 53 through the world and back', () => {
    const world = freshWorld();
    const rs = ruleSetOf(PRO_RULES.values as never, 'pro');
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const comp = world.competitions.find((c) => c.teamIds.includes(seat))!;
    (world as { week: number }).week = 1; // in season: past the roster deadline
    // A free agent: a young player another club let go (he cleared waivers), on no club's roster now.
    const other = comp.teamIds.find((t) => t !== seat)!;
    const fa = world.rosters.get(other)!.find((id) => (world.people.get(id)?.playing?.eligibility?.pro?.accruedSeasons ?? 0) === 0)!;
    world.rosters.set(other, world.rosters.get(other)!.filter((id) => id !== fa));
    const built = leagueRostersFromWorld(world, comp.id, rs);
    expect(built.over).toEqual([]);
    expect(built.state.practiceSquadsOpen).toBe(true);
    const before = roster.clubCounts(built.state.clubs.find((c) => c.clubId === seat)!, built.state.players, built.rules);

    const facts = roster.applyEvent(built.state, { type: 'set_player_facts', facts: [playerFactsOf(world, fa)] }, built.rules);
    expect(facts.ok).toBe(true);
    const r = roster.applyTransaction((facts as roster.Accepted).state, { type: 'sign_practice_squad', clubId: seat, personId: fa }, built.rules);
    expect(r.ok).toBe(true);
    writeBackRosters(world, (r as roster.Accepted).state, [seat]);

    // The world: he is on the club, on the practice squad, not on the active list or the game-day squad source.
    expect(world.rosters.get(seat)).toContain(fa);
    expect(loop.rosterListOf(world, seat, fa)).toBe('practice_squad');
    expect(loop.activeRoster(world, seat)).not.toContain(fa);
    expect(loop.activeRoster(world, seat)).toHaveLength(before.roster);

    // The next read of the league's rosters: no club over a limit; the 53 count is unchanged, the squad holds one.
    const again = leagueRostersFromWorld(world, comp.id, rs);
    expect(again.over).toEqual([]);
    const club = again.state.clubs.find((c) => c.clubId === seat)!;
    const counts = roster.clubCounts(club, again.state.players, again.rules);
    expect(counts.roster).toBe(before.roster);
    expect(counts.practiceSquad).toBe(before.practiceSquad + 1);
    expect(club.entries.find((e) => e.personId === fa)?.list).toBe('practice_squad');

    // The roster screen's table: the player is on the practice squad row, the active count is within 53.
    const slots = liveWorldTables(world).rosterSlots as readonly Slot[];
    expect(slots.find((s) => s.personId === fa)?.list).toBe('practice_squad');
    const limits = worldRosterLimits(world, PRO_RULES, 'pro');
    expect(limits).toEqual({ active: 53, practice_squad: 16 });
    const active = slots.filter((s) => s.teamId === seat && s.list === 'active').length;
    expect(active).toBe(before.roster);
    expect(active).toBeLessThanOrEqual(53);

    // An older save: no lists in the world, the saved roster state still knows them.
    world.systemState.delete(loop.ROSTER_LISTS_KEY);
    expect(loop.rosterListOf(world, seat, fa)).toBe('active');
    expect(listsFromSavedState(world, again.state)).toEqual([seat]);
    expect(loop.rosterListOf(world, seat, fa)).toBe('practice_squad');
    expect(listsFromSavedState(world, again.state)).toEqual([]); // once

    // A new league year (RL-02): the squad is gone; he stays with the club on the offseason roster.
    loop.newLeagueYearLists(world);
    expect(loop.rosterListOf(world, seat, fa)).toBe('active');
    expect(world.systemState.has(loop.ROSTER_LISTS_KEY)).toBe(false);
  }, 300_000);

  it('shows the 90-man offseason roster from the league year to the cutdown, then the 53 and the squad', () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    expect(world.week).toBe(0);
    expect(worldRosterLimits(world, PRO_RULES, 'pro')).toEqual({ offseason: 90 });
    expect(activeListKey(world, 'pro')).toBe('offseason');
    const slots = liveWorldTables(world).rosterSlots as readonly Slot[];
    expect(slots.filter((s) => s.teamId === seat).every((s) => s.list === 'offseason')).toBe(true);
    // The cut still goes to the season's 53 (the cutdown screen reads the season limits).
    expect(rosterLimits(PRO_RULES, 'pro')).toEqual({ active: 53, practice_squad: 16 });
    // College has one roster limit all year.
    expect(Object.keys(worldRosterLimits(world, { values: [{ key: 'league.roster_limit', value: 105 }] }, 'college'))).toEqual(['active']);
    (world as { week: number }).week = 1;
    expect(activeListKey(world, 'pro')).toBe('active');
  }, 300_000);
});
