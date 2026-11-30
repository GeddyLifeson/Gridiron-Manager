// Every event line the player can see has a real sentence (Marlon 2026-11-30: history lists showed
// "awards.line.record" and "title won"). The list covers the app world's registry and every event type
// list the packages export, so a new type without words fails here before it reaches a screen.
import { describe, expect, it } from 'vitest';
import * as career from '@gm/career';
import { awards, compliance } from '@gm/league';
import * as people from '@gm/people';
import { health, loop, portal, records, tiers, turnover } from '@gm/world';
import type { EventTypeDef } from '@gm/schema';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { competitionLabel, eventLine, eventLineKeys, lineTextOf, valueWords } from '../../src/newgame/event-lines.ts';

function allTypes(): EventTypeDef[] {
  const out = new Map<string, EventTypeDef>();
  const reg = loop.worldLogOptions(new Map(), worldLogInput()).registry;
  for (const id of reg.ids()) out.set(id, reg.get(id)!);
  const lists: readonly (readonly EventTypeDef[])[] = [
    career.agents.AGENT_EVENT_TYPES, career.reputation.REPUTATION_EVENT_TYPES, career.staff.STAFF_EVENT_TYPES, career.record.RECORD_EVENT_TYPES,
    career.positions.POSITION_EVENT_TYPES, career.market.MARKET_EVENT_TYPES, career.crisis.CRISIS_EVENT_TYPES, career.ladder.LADDER_EVENT_TYPES,
    awards.HONOUR_EVENT_TYPES, compliance.COMPLIANCE_EVENT_TYPES, people.cohorts.COHORT_EVENT_TYPES, people.needs.NEEDS_EVENT_TYPES,
    health.HEALTH_EVENT_TYPES, portal.PORTAL_EVENT_TYPES, records.RECORDS_EVENT_TYPES, tiers.TIER_EVENT_TYPES,
    turnover.COACH_EVENT_TYPES, turnover.OFF_LADDER_EVENT_TYPES, turnover.TURNOVER_EVENT_TYPES, loop.WORLD_EVENT_TYPES,
  ];
  for (const l of lists) for (const t of l) if (!out.has(t.id)) out.set(t.id, t);
  return [...out.values()];
}

describe('event lines (raw keys never reach the screen)', () => {
  const types = allTypes();

  it('every event type the game can log has a sentence for its line template', () => {
    expect(types.length).toBeGreaterThan(70);
    const missing = types.filter((t) => eventLine(t.lineTemplate) === undefined).map((t) => `${t.id} -> ${t.lineTemplate}`);
    expect(missing).toEqual([]);
  });

  it('every {slot} of a sentence is a field of each type that uses it', () => {
    const bad: string[] = [];
    for (const t of types) {
      const line = eventLine(t.lineTemplate);
      if (!line) continue;
      for (const m of line.matchAll(/\{(\w+)\}/g)) if (!(m[1]! in t.payloadSchema)) bad.push(`${t.id}: {${m[1]}}`);
    }
    expect(bad).toEqual([]);
  });

  it('no sentence is itself a key or an id', () => {
    const raw = eventLineKeys().filter((k) => /^[a-z_]+(\.[a-z_]+)+$/.test(eventLine(k)!) || /\b[a-z]+_[a-z_]+\b/.test(eventLine(k)!.replace(/\{\w+\}/g, '')));
    expect(raw).toEqual([]);
  });

  it('ids in a line are put in words; an unknown key falls back to words, not the key', () => {
    expect(valueWords('pass_yards_season')).toBe('single-season passing yards');
    expect(valueWords('hall.pro')).toBe('Pro Hall of Fame');
    expect(valueWords('some_new_id')).toBe('some new id');
    expect(valueWords(42)).toBe(42);
    expect(lineTextOf('awards.line.record')).not.toContain('awards.line');
    expect(lineTextOf('event.never_written_type')).toBe('Never written type');
    expect(competitionLabel('college_top')).toBe('College top division');
    expect(competitionLabel('college_second')).toBe('College second division');
  });
});
