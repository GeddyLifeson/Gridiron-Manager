// The game-day frame of the open game (G-62) as the career root draws it: the app-services frame host over the
// live session, and the route source of the three frame screens (game.pregame, game.halftime, game.postgame).
import { gameFrame } from '@gm/app-services';
import type { FrameCommand, FrameExtras, GameFrameSource } from '../screens/game-frame/GameFrame.tsx';
import type { CareerPort, GameSession } from './port.ts';

export type LiveFrame = gameFrame.GameFrame;

/** The frame host's own default theme for a talk given without one (read-models/game-frame host). */
const DEFAULT_HALFTIME_THEME = 'calm_detailed';

/** A new frame for the session; tasks belong to the boss when the user's seat is below head coach (S4). */
export function newFrame(session: GameSession, port: Pick<CareerPort, 'names' | 'liveSeat' | 'frameContext'>): LiveFrame {
  const names = port.names(session);
  const seat = port.liveSeat?.(session) ?? null;
  const fc = port.frameContext?.(session) ?? null;
  return gameFrame.frameForSession(session, { playerName: (id) => names.playerName(id), ownsTasks: seat === null, ...(fc ? { stakes: fc.stakes, context: fc.context } : {}) });
}

/** The route source of the frame screens: views from the frame, commands back into it, then a redraw. */
export function frameSource(frame: LiveFrame, session: GameSession, port: Pick<CareerPort, 'names' | 'frameTalk'>, redraw: () => void, done?: () => void): Omit<GameFrameSource, 'extras'> & { extras(): FrameExtras } {
  const names = port.names(session);
  // A talk the frame takes (pregame talk task with a theme, halftime team talk) reaches this game through the room.
  const talkOf = (c: FrameCommand): { when: 'pregame' | 'halftime'; theme: string } | null => {
    const x = c as { type: string; task?: string; theme?: unknown; item?: { kind?: string; theme?: unknown } };
    if (x.type === 'pregame.do_task' && x.task === 'talk' && typeof x.theme === 'string') return { when: 'pregame', theme: x.theme };
    if (x.type === 'halftime.add' && x.item?.kind === 'team_talk') return { when: 'halftime', theme: typeof x.item.theme === 'string' ? x.item.theme : DEFAULT_HALFTIME_THEME };
    return null;
  };
  return {
    pregame: () => frame.view().pregame,
    halftime: () => frame.view().halftime,
    postgame: () => frame.view().postgame,
    send: (c: FrameCommand) => {
      const ok = frame.send(c as unknown as Parameters<LiveFrame['send']>[0]);
      const talk = ok ? talkOf(c) : null;
      if (talk) port.frameTalk?.(session, talk.when, talk.theme);
      redraw();
    },
    extras: (): FrameExtras => {
      const v = frame.view();
      return {
        phase: v.phase, refused: v.refused, planLocked: v.planLocked, choices: v.choices,
        box: v.postgame?.box ?? [], players: v.postgame?.players ?? [],
        teamNames: [names.teamName(0), names.teamName(1)], userSide: session.userSide,
      };
    },
    ...(done ? { done } : {}),
  };
}
