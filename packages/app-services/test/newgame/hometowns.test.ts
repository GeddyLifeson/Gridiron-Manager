// World people grow up in a town (G-18 hometowns, drawn inside their state), so a prospect who grew up in a
// club's metro counts as local (DC-03, F-draft-circuit-0002/0007): his visit does not count against the 30.
import { describe, it, expect } from 'vitest';
import { generation, loop, turnover } from '@gm/world';
import { world as worldContent } from '@gm/football-content';
import { stream } from '@gm/engine-core';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

const SEED = { hi: 0x7e57, lo: 0x2 } as const;
const raw = worldContent.RAW_WORLD_CONTENT as unknown as generation.RawContent;
const table = raw.hometowns.states as Record<string, { players: number; towns?: [string, number, number | null, number | null][] }>;

describe('hometowns', () => {
  it('draws a town inside the state by player counts, the tail as no town', () => {
    const draw = generation.makeHometownSource(raw);
    const tx = table['TX']!;
    const shipped = new Set(tx.towns!.map((t) => `${t[0]}, TX`));
    const n = 40_000;
    let none = 0, houston = 0;
    for (let i = 0; i < n; i++) {
      const t = draw('TX', stream(SEED, 'test.hometown', [i]));
      if (t === null) { none++; continue; }
      expect(shipped.has(t)).toBe(true);
      if (t === 'Houston, TX') houston++;
    }
    const tail = tx.players - tx.towns!.reduce((a, t) => a + t[1], 0);
    expect(Math.abs(none / n - tail / tx.players)).toBeLessThan(0.005);
    expect(Math.abs(houston / n - tx.towns!.find((t) => t[0] === 'Houston')![1] / tx.players)).toBeLessThan(0.005);
    expect(draw('great_lakes', stream(SEED, 'test.hometown', [0]))).toBeNull();
  });

  it('every shipped town has a metro entry, and big metros resolve', () => {
    const towns = worldContent.metroAreas.towns;
    for (const [st, v] of Object.entries(table)) for (const t of v.towns ?? []) expect(`${t[0]}, ${st}` in towns).toBe(true);
    expect(worldContent.metroOfTown('Houston, TX')).toBe('26420');
    expect(worldContent.metroOfTown('Glenn Heights, TX')).toBe('19100');
    expect(worldContent.metroOfTown('Nowhere, ZZ')).toBeNull();
    // Unresolved towns stay a small share of the shipped players.
    const unresolved = new Set(worldContent.metroAreas.unresolvedTowns);
    let lost = 0, all = 0;
    for (const [st, v] of Object.entries(table)) for (const t of v.towns ?? []) { all += t[1]; if (unresolved.has(`${t[0]}, ${st}`)) lost += t[1]; }
    expect(lost / all).toBeLessThan(0.02);
  });

  it('world newcomers and founding people carry towns, and growing up in the club metro is local', () => {
    const app = appWorldContent();
    const setup = generation.createSetup({ seedHex: '00000000c0ffee02', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, hometown: app.hometown, ...worldLogInput() });
    const people = [...world.people.values()];
    const withTown = people.filter((p) => p.hometown !== null);
    expect(withTown.length / people.length).toBeGreaterThan(0.9);
    // A founding person's town lies in his home state.
    for (const p of withTown.slice(0, 500)) expect(p.hometown!.endsWith(`, ${p.life!.homeRegion}`)).toBe(true);
    // Local by hometown: a person from the club's metro, with no college in it.
    const club = world.teams.find((t) => turnover.metroOfTeam(world, t.id) !== null);
    expect(club).toBeDefined();
    const metro = turnover.metroOfTeam(world, club!.id)!;
    const local = withTown.find((p) => turnover.metroOfPerson(world, p.id) === metro);
    const away = withTown.find((p) => { const m = turnover.metroOfPerson(world, p.id); return m !== null && m !== metro; });
    expect(local && away).toBeTruthy();
    expect(turnover.isLocalTo(world, club!.id, local!.id, null)).toBe(true);
    expect(turnover.isLocalTo(world, club!.id, away!.id, null)).toBe(false);
  });
});
