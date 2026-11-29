// J4.6.1 a unit sent short or long: laid on the eleven slots by role (tick-resolver/fielded.ts).
import { describe, it, expect } from 'vitest';
import { fieldedUnit } from '../../src/tick-resolver/fielded.ts';

const ROLES = ['LT', 'LG', 'C', 'RG', 'RT', 'Q', 'R', 'X', 'Z', 'Y', 'H'];
const team = { teamId: 1, players: Array.from({ length: 20 }, (_, i) => ({ playerId: i + 1 })) } as never;
const unit = (ids: number[], roles = ROLES) => ids.map((playerId, i) => ({ playerId, role: roles[i] ?? 'extra' }));

describe('a unit of more or fewer than eleven', () => {
  it('ten men: the empty slot is missing and a bench player stands in it off the field', () => {
    const sent = unit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]).filter((p) => p.role !== 'Z');
    const f = fieldedUnit(sent, ROLES, team);
    expect(f.players).toHaveLength(11);
    expect(f.missing).toEqual([8]);
    expect(f.players[8]).toEqual({ playerId: 9, role: 'Z' }); // the man who never came on, on the sideline
    expect(f.extra).toBe(false);
  });
  it('twelve men: every slot filled by role and the man left over is the extra', () => {
    const f = fieldedUnit(unit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), ROLES, team);
    expect(f.players.map((p) => p.playerId)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(f).toMatchObject({ missing: [], extra: true });
  });
  it('a wrong man with the right label keeps the slot', () => {
    const f = fieldedUnit(unit([1, 2, 3, 4, 5, 6, 7, 8, 15, 10, 11]), ROLES, team);
    expect(f.players[8]!.playerId).toBe(15);
    expect(f).toMatchObject({ missing: [], extra: false });
  });
});
