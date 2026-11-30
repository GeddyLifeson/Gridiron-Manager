// Every coach-creation notice and problem the new-game screen can list has a sentence (Marlon 2026-11-30:
// raw keys on screen). The keys are read from career's creation check so a new one without words fails here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasNewGameText, nt, words } from '../../src/screens/new-game/text.ts';

const SRC = readFileSync(new URL('../../../career/src/coach/creation.ts', import.meta.url), 'utf8');

describe('new-game creation text', () => {
  it('has a sentence for every coach.create key', () => {
    const keys = [...new Set(SRC.match(/'coach\.create\.[a-z_]+'/g)!.map((k) => k.slice(1, -1)))];
    expect(keys.length).toBeGreaterThan(30);
    expect(keys.filter((k) => !hasNewGameText(k))).toEqual([]);
  });
  it('fills slots and leaves no braces', () => {
    expect(nt('coach.create.age_moved_up', { from: 21, to: 22 })).toBe('Age moved up from 21 to 22 so the career fits.');
  });
  it('words() turns an id into capitalised words', () => {
    expect(words('former_pro_player')).toBe('Former pro player');
  });
});
