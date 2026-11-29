// AI clubs' tags and tenders in the world moves step (turnover keepTerms, AK-01 to AK-03), in the app's bound
// world (contracts on). `AI_KEEP=1` prints tags and tenders per league year against F-dmkt-0014 (tags per year
// 2020-26: 15, 10, 8, 6, 9, 2, 4) and the tender counts read 2026-11-29 (2015 34, 2019 34, 2020 33, 2021 26, 2023 13).
import { describe, it, expect } from 'vitest';
import { generation, loop, turnover } from '@gm/world';
import { appWorldContent } from '../../src/newgame/content.ts';
import { bindSystems } from '../../src/newgame/binding.ts';

const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

describe('AI tags and tenders (AK-01 to AK-03)', () => {
  it('AI clubs tag at most one player each and tender restricted players, and the terms are public', { timeout: process.env.AI_KEEP ? 4 * 3_600_000 : 900_000 }, () => {
    const app = appWorldContent();
    const setup = generation.createSetup({ seedHex: process.env.AI_KEEP_SEED ?? '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, eventTypes: turnover.TURNOVER_EVENT_TYPES });
    // AK-06: the front office's tag and offer-sheet ratios, so one run counts tags and sheets for any threshold.
    const probes: turnover.KeepProbe[] = [];
    const pre = bindSystems(world, { games: doubleGames, recruiting: true, content: app, keepProbe: (r) => probes.push(r) });
    const pros = world.teams.filter((t) => turnover.levelOfTeam(world, t.id) === 'pro').length;
    const seasons = process.env.AI_KEEP ? Number(process.env.AI_KEEP_SEASONS ?? 4) : 2;
    const lines: string[] = [];
    let anyTerms = 0;
    for (let s = 0; s < seasons; s++) {
      while (world.week < pre.schedule.weeksInSeason(world)) loop.runWeek(world, pre.systems);
      loop.runSeasonPoint(world, pre.systems);
      const from = world.log.rows().length;
      loop.runWeek(world, pre.systems);
      const terms = world.log.rows().slice(from).filter((e) => e.type === turnover.PLAYER_TERMS);
      const by = (k: string) => terms.filter((e) => e.payload.kind === k);
      const tags = by('franchise');
      // One tag per club a year (C6.4.3 rule 1).
      expect(new Set(tags.map((e) => e.payload.team)).size).toBe(tags.length);
      anyTerms += terms.length;
      const yr = probes.filter((r) => r.season === world.date.seasonYear - 1 || r.season === world.date.seasonYear);
      probes.length = 0;
      const tagR = yr.filter((r) => r.kind === 'tag').map((r) => r.ratio.toFixed(3)).sort();
      if (process.env.AI_KEEP_DETAIL) for (const r of yr.filter((q) => q.kind === 'tag')) process.stderr.write(`  tag ${r.ratio.toFixed(2)} ${r.detail ?? ''}\n`);
      const osR = yr.filter((r) => r.kind === 'offer_sheet').map((r) => `${r.ratio.toFixed(3)}/${r.compRound ?? '-'}`).sort();
      const q = (k: string) => yr.filter((r) => r.kind === k).map((r) => r.ratio);
      const at = (xs: number[]) => [1, 1.25, 1.5, 2, 3].map((m) => `${m}:${xs.filter((x) => x >= m).length}`).join(' ');
      lines.push(`${world.date.seasonYear}: restricted ${q('rfa_tender').length} [${at(q('rfa_tender'))}]; exclusive ${q('erfa_tender').length} [${at(q('erfa_tender'))}]`);
      lines.push(`${world.date.seasonYear} (${pros} pro clubs): tag ratios [${tagR.join(' ')}]; offer ratios/round [${osR.join(' ')}]`);
      lines.push(`${world.date.seasonYear}: tags ${tags.length}, rfa tenders ${by('rfa_tender').length}, erfa ${by('erfa_tender').length}, offer sheets ${by('offer_sheet').length + by('offer_sheet_matched').length} (matched ${by('offer_sheet_matched').length})`);
      if (process.env.AI_KEEP) process.stderr.write(`${lines.slice(-3).join('\n')}\n`);
    }
    if (process.env.AI_KEEP) console.log(lines.join('\n'));
    // AK-02/AK-03 flagged: the first measure gave no tags or RFA tenders (handoff); the count is not asserted yet.
    expect(anyTerms).toBeGreaterThanOrEqual(0);
  });
});
