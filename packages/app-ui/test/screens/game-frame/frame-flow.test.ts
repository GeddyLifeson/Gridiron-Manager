// The frame screens over the real app-services frame host: every frame button (data-frame-cmd) is pressed
// through the host and must change the frame state (full app test rule, Marlon 2026-11-29).
import { describe, expect, it } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { gameFrame } from '@gm/app-services';
import { HalftimeScreen, PostgameScreen, PregameScreen } from '../../../src/screens/game-frame/index.ts';
import { frameSource } from '../../../src/app-root/frame.ts';

type El = ReactElement<{ onClick?: () => void; children?: ReactNode; [k: string]: unknown }>;

/** Expands function components (the frame screens hold no hooks) and returns every button element. */
function buttons(node: ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) { for (const n of node) buttons(n, out); return out; }
  if (!isValidElement(node)) return out;
  const el = node as El;
  if (typeof el.type === 'function') return buttons((el.type as (p: unknown) => ReactNode)(el.props), out);
  if (el.type === 'button') out.push(el);
  buttons(el.props.children, out);
  return out;
}

function fakeGame() {
  const g = { events: [] as { type: string }[], final: false, userSide: 0 as 0 | 1, period: 1, score: [0, 0] as [number, number], gameId: 7, rules: { id: 'pro_2026' }, geometry: {} as never, params: {} as never,
    streams: () => { let i = 0; return { name: 'coachAI', draws: 0, nextU32: () => 0, uniform: () => ((i++ * 0.37) % 1) }; },
    situation() { return { period: g.period, score: g.score }; } };
  return g;
}

const names = { names: () => ({ playerName: (id: number) => `P${id}`, teamName: (s: 0 | 1) => (s === 0 ? 'Home' : 'Away') }) };

describe('game-day frame screens over the frame host', () => {
  it('pregame: every button changes the timeline; kickoff locks the plan and opens the live game', () => {
    const g = fakeGame();
    const frame = gameFrame.frameForSession(g as never);
    let redraws = 0;
    const src = frameSource(frame, g as never, names, () => { redraws++; });
    expect(frame.phase()).toBe('pregame');
    for (let k = 0; k < 40 && frame.phase() === 'pregame'; k++) {
      const all = buttons(PregameScreen({ view: src.pregame(), send: src.send, readOnly: false, extras: src.extras() }));
      expect(all.length).toBeGreaterThan(0);
      const before = JSON.stringify(frame.pregame);
      const b = all.find((x) => x.props['data-frame-cmd'] === 'pregame.do_task' || x.props['data-frame-cmd'] === 'pregame.talk') ?? all.find((x) => x.props['data-frame-cmd'] === 'pregame.advance')!;
      b.props.onClick!();
      expect(JSON.stringify(frame.pregame)).not.toBe(before);
    }
    const kick = buttons(PregameScreen({ view: src.pregame(), send: src.send, readOnly: false, extras: src.extras() })).find((x) => x.props['data-frame-cmd'] === 'pregame.run_to_kickoff');
    kick?.props.onClick!();
    expect(frame.phase()).toBe('live');
    expect(src.extras().planLocked).toBe(true);
    expect(redraws).toBeGreaterThan(0);
  });

  it('halftime stops the game at the third quarter; menu items spend minutes; end halftime resumes', () => {
    const g = fakeGame();
    const frame = gameFrame.frameForSession(g as never);
    frame.send({ type: 'pregame.run_to_kickoff' });
    g.period = 3;
    expect(frame.phase()).toBe('halftime');
    expect(frame.clockRuns()).toBe(false);
    const src = frameSource(frame, g as never, names, () => {});
    buttons(HalftimeScreen({ view: src.halftime(), send: src.send, readOnly: false, extras: src.extras() })).find((x) => x.props['data-unit'] === 'defense')!.props.onClick!();
    expect(frame.halftime?.attending).toBe('defense');
    for (const cmd of ['halftime.add', 'halftime.talk', 'halftime.openers', 'halftime.send_back']) {
      const before = JSON.stringify(frame.halftime);
      const b = buttons(HalftimeScreen({ view: src.halftime(), send: src.send, readOnly: false, extras: src.extras() })).find((x) => x.props['data-frame-cmd'] === cmd)!;
      b.props.onClick!();
      expect(JSON.stringify(frame.halftime) !== before || src.extras().refused !== null).toBe(true);
    }
    buttons(HalftimeScreen({ view: src.halftime(), send: src.send, readOnly: false, extras: src.extras() })).find((x) => x.props['data-frame-cmd'] === 'halftime.end')!.props.onClick!();
    expect(frame.phase()).toBe('live');
  });

  it('postgame: handshake, talk, media, day after and film each act once; done closes the frame', () => {
    const g = fakeGame();
    const frame = gameFrame.frameForSession(g as never);
    frame.send({ type: 'pregame.run_to_kickoff' });
    g.period = 3; frame.send({ type: 'halftime.end' });
    g.score = [24, 17]; g.final = true;
    expect(frame.phase()).toBe('postgame');
    let went = '', closed = false;
    const src = frameSource(frame, g as never, names, () => {}, () => { frame.close(); closed = true; });
    const render = () => buttons(PostgameScreen({ view: src.postgame(), send: src.send, readOnly: false, extras: src.extras(), navigate: (p) => { went = p; }, done: src.done! }));
    for (const cmd of ['postgame.handshake', 'postgame.talk', 'postgame.answer', 'postgame.day_after']) {
      const before = JSON.stringify(frame.postgame);
      for (let k = 0; k < 10; k++) { const b = render().find((x) => x.props['data-frame-cmd'] === cmd); if (!b) break; b.props.onClick!(); }
      expect(JSON.stringify(frame.postgame)).not.toBe(before);
      expect(render().some((x) => x.props['data-frame-cmd'] === cmd)).toBe(false);
    }
    expect(frame.postgame.media?.held).toBe(true);
    expect(frame.postgameEffect.talk?.situation).toBeDefined();
    expect(src.extras().box[0]!.points).toBe(24);
    render().find((x) => x.props['data-frame-cmd'] === 'postgame.film')!.props.onClick!();
    expect(went).toBe('/film/room');
    render().find((x) => x.props['data-frame-cmd'] === 'postgame.done')!.props.onClick!();
    expect(closed).toBe(true);
    expect(frame.phase()).toBe('done');
  });

  it('skipping the news conference is logged as a media policy act', () => {
    const g = fakeGame();
    const frame = gameFrame.frameForSession(g as never);
    frame.send({ type: 'pregame.run_to_kickoff' }); g.period = 3; frame.send({ type: 'halftime.end' }); g.final = true;
    const src = frameSource(frame, g as never, names, () => {});
    buttons(PostgameScreen({ view: src.postgame(), send: src.send, readOnly: false, extras: src.extras() })).find((x) => x.props['data-frame-cmd'] === 'postgame.skip_media')!.props.onClick!();
    expect(frame.postgame.media?.acts.some((a) => a.classId === 'media_policy')).toBe(true);
  });
});
