// The app world's event registry: every bound step's types register, and the registry accepts them all.
import { describe, it, expect } from 'vitest';
import { loop } from '@gm/world';
import { worldLogInput } from '../../src/newgame/event-types.ts';

describe('app world event types', () => {
  it('build one registry holding the records and staff work week types', () => {
    const opts = loop.worldLogOptions(new Map(), worldLogInput());
    for (const id of ['team_season_finished', 'label_formed', 'duty_performed', 'duty_graded', 'ga_seat_ended']) expect(opts.registry.get(id)?.id).toBe(id);
  });

  it('register team_season_finished even when the caller lists only turnover types (statistics step, X3.4.1)', () => {
    const opts = loop.worldLogOptions(new Map(), { eventTypes: [] });
    expect(opts.registry.get('team_season_finished')?.id).toBe('team_season_finished');
  });
});
