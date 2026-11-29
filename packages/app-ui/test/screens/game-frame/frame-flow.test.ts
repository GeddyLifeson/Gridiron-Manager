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

  it('halftime new call: a plan call off the sheet goes onto the live sheet and leaves the menu', () => {
    const g = fakeGame() as ReturnType<typeof fakeGame> & Record<string, unknown>;
    const entry = (id: string, label: string) => ({ id, label, call: { unit: 'offense', tags: [] }, spokenTenths: 10, readiness: 'repped', tags: [], onBand: true, signal: false, replacement: null });
    const sheets: Record<string, { boxes: { id: string; entries: ReturnType<typeof entry>[] }[] }> = { offense: { boxes: [{ id: 'open', entries: [entry('a', 'Spider 2 Y Banana')] }] } };
    g['driver'] = { state: { cfg: { sheets, pool: { offense: [entry('a', 'Spider 2 Y Banana'), entry('b', 'Gun Trey Mesh'), entry('c', 'Duo Weak')] } } } };
    g['addCall'] = (unit: string, e: ReturnType<typeof entry>) => {
      const s = sheets[unit]!; let box = s.boxes.find((b) => b.id === 'in_game');
      if (!box) { box = { id: 'in_game', entries: [] }; s.boxes.push(box); }
      box.entries.push(e); return true;
    };
    const frame = gameFrame.frameForSession(g as never);
    frame.send({ type: 'pregame.run_to_kickoff' }); g.period = 3;
    frame.send({ type: 'halftime.open', attending: 'offense' });
    const src = frameSource(frame, g as never, names, () => {});
    expect(src.extras().choices.newCalls?.map((c) => c.label)).toEqual(['Gun Trey Mesh', 'Duo Weak']);
    const press = () => buttons(HalftimeScreen({ view: src.halftime(), send: src.send, readOnly: false, extras: src.extras() })).filter((x) => x.props['data-frame-cmd'] === 'halftime.new_call');
    expect(press().length).toBe(2);
    press().find((x) => x.props['data-call'] === 'b')!.props.onClick!();
    expect(src.extras().refused).toBeNull();
    expect(sheets['offense']!.boxes.find((b) => b.id === 'in_game')!.entries.map((e) => [e.id, e.label])).toEqual([['in_game/h1', 'Gun Trey Mesh']]);
    expect(frame.halftimeNewCalls).toBe(1);
    expect(press().map((x) => x.props['data-call'])).toEqual(['c']);
    // A call that is not in the plan is refused and nothing moves.
    expect(frame.send({ type: 'halftime.add', item: { kind: 'adjustment', adjustment: { id: 'x', unit: 'offense', kind: 'new_call', target: 'zzz', citedProblem: '', players: [], chosenBy: 'user' } } })).toBe(false);
    expect(src.extras().refused).toBe('call_not_in_plan');
  });

  it('the frame record replays: the same log over the same game gives the same record', () => {
    const play = (log?: readonly unknown[]) => {
      const g = fakeGame();
      const frame = gameFrame.frameForSession(g as never);
      // A replay steps the game with the log: halftime commands at the third quarter, postgame ones after the final.
      if (log) for (const c of log as { type: string }[]) {
        if (c.type.startsWith('halftime')) g.period = 3;
        if (c.type.startsWith('postgame')) { g.period = 3; g.score = [24, 17]; g.final = true; }
        expect(frame.send(c as never)).toBe(true);
      }
      else {
        for (let k = 0; k < 40 && !frame.send({ type: 'pregame.do_task', task: 'talk', theme: 'calm_detailed' } as never); k++) frame.send({ type: 'pregame.advance' });
        frame.send({ type: 'pregame.run_to_kickoff' });
      }
      g.period = 3;
      if (!log) frame.send({ type: 'halftime.end' });
      g.score = [24, 17]; g.final = true;
      if (!log) { frame.send({ type: 'postgame.talk', tone: 'proud', points: [], callouts: [] }); frame.send({ type: 'postgame.day_after', choice: frame.view().choices.dayAfter[0]! } as never); frame.send({ type: 'postgame.skip_media' }); }
      return frame.record();
    };
    const first = play();
    expect(first.log.length).toBeGreaterThanOrEqual(5);
    expect(first.effects.acts.map((a) => a.classId)).toEqual(['media_policy']);
    expect(first.pregameTalk).not.toBeNull();
    expect(JSON.stringify(play(first.log))).toBe(JSON.stringify(first));
  });

  it('skipping the news conference is logged as a media policy act', () => {
    const g = fakeGame();
    const frame = gameFrame.frameForSession(g as never);
    frame.send({ type: 'pregame.run_to_kickoff' }); g.period = 3; frame.send({ type: 'halftime.end' }); g.final = true;
    const src = frameSource(frame, g as never, names, () => {});
    buttons(PostgameScreen({ view: src.postgame(), send: src.send, readOnly: false, extras: src.extras() })).find((x) => x.props['data-frame-cmd'] === 'postgame.skip_media')!.props.onClick!();
    expect(frame.postgame.media?.acts.some((a) => a.classId === 'media_policy')).toBe(true);
  });

  it('talks taken on the frame reach the game through the port: the pregame theme, and a halftime talk with its theme', () => {
    const g = fakeGame();
    const frame = gameFrame.frameForSession(g as never);
    const talks: string[] = [];
    const src = frameSource(frame, g as never, { ...names, frameTalk: (_s, when, theme) => { talks.push(`${when}:${theme}`); } }, () => {});
    const theme = src.extras().choices.talkThemes[1]!;
    for (let k = 0; k < 40 && talks.length === 0; k++) {
      src.send({ type: 'pregame.do_task', task: 'talk', theme } as never);
      if (talks.length === 0) src.send({ type: 'pregame.advance' } as never);
    }
    expect(talks).toEqual([`pregame:${theme}`]);
    src.send({ type: 'pregame.run_to_kickoff' } as never);
    g.period = 3;
    src.send({ type: 'halftime.open', attending: 'offense' } as never);
    const again = buttons(HalftimeScreen({ view: src.halftime(), send: src.send, readOnly: false, extras: src.extras() })).find((b) => b.props['data-frame-cmd'] === 'halftime.talk' && b.props['data-theme'] === theme);
    expect(again).toBeDefined();
    again!.props.onClick!();
    expect(talks).toEqual([`pregame:${theme}`, `halftime:${theme}`]);
  });
});
