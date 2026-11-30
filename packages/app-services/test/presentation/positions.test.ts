// Film positions per slot (Marlon, 2026-11-30): real jobs, not unit names, on offense, defense and every kick unit.
import { describe, it, expect } from 'vitest';
import { callPositions } from '../../src/presentation/live/positions.ts';
import type { PlayCalls } from '@gm/schema';

const eleven = (unit: string) => Array.from({ length: 11 }, (_, i) => ({ playerId: 100 + i, role: unit }));
type Call = PlayCalls['snapping'] | PlayCalls['opposing'];
const call = (c: Record<string, unknown>) => c as unknown as Call;

describe('film positions', () => {
  it('offense: line, QB, X and Z, and Y/H by who stands there', () => {
    const pos: Record<number, string> = { 106: 'RB', 109: 'TE', 110: 'WR' };
    expect(callPositions(call({ unit: 'offense', players: eleven('offense') }), (id) => pos[id]))
      .toEqual(['LT', 'LG', 'C', 'RG', 'RT', 'QB', 'RB', 'X', 'Z', 'TE', 'Slot']);
    const twoTe: Record<number, string> = { 109: 'TE', 110: 'TE' }, fb: Record<number, string> = { 110: 'FB' };
    expect(callPositions(call({ unit: 'offense', players: eleven('offense') }), (id) => twoTe[id]).slice(9)).toEqual(['TE', 'TE2']);
    expect(callPositions(call({ unit: 'offense', players: eleven('offense') }), (id) => fb[id])[10]).toBe('FB');
  });

  it('defense: front, Mike/Will/Sam, nickel for a back in the Sam slot, nose and OLB on an odd line', () => {
    const pos: Record<number, string> = { 100: 'OLB', 102: 'NT', 106: 'CB' };
    expect(callPositions(call({ unit: 'defense', players: eleven('defense') }), (id) => pos[id]))
      .toEqual(['LOLB', 'LDT', 'NT', 'RDE', 'Mike', 'Will', 'Nickel', 'LCB', 'RCB', 'SS', 'FS']);
  });

  it('kick units by kind', () => {
    const none = () => undefined;
    expect(callPositions(call({ unit: 'kick', kickKind: 'punt', players: eleven('kick') }), none))
      .toEqual(['LS', 'LG', 'RG', 'LT', 'RT', 'Gunner L', 'Gunner R', 'Wing L', 'Wing R', 'PP', 'P']);
    expect(callPositions(call({ unit: 'kick', kickKind: 'kickoff', players: eleven('kick') }), none))
      .toEqual(['L5', 'L4', 'L3', 'L2', 'L1', 'R1', 'R2', 'R3', 'R4', 'R5', 'K']);
    expect(callPositions(call({ unit: 'kick', kickKind: 'field_goal', players: eleven('kick') }), none).slice(9)).toEqual(['H', 'K']);
    expect(callPositions(call({ unit: 'return', returnKind: 'punt_return', players: eleven('return') }), none).slice(6))
      .toEqual(['Jammer L', 'Jammer R', 'Wall L', 'Wall R', 'PR']);
    expect(callPositions(call({ unit: 'return', returnKind: 'kick_return', players: eleven('return') }), none).slice(4, 6)).toEqual(['Front 5', 'Upback 1']);
  });

  it('a unit of other than eleven keeps the call labels', () => {
    expect(callPositions(call({ unit: 'kick', kickKind: 'punt', players: eleven('kick').slice(0, 10) }), () => undefined)).toEqual(Array(10).fill('kick'));
  });
});
