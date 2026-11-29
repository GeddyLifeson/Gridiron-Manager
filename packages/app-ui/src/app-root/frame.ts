// The game-day frame of the open game (G-62) as the career root draws it: the app-services frame host over the
// live session, and the route source of the three frame screens (game.pregame, game.halftime, game.postgame).
import { gameFrame } from '@gm/app-services';
import type { FrameCommand, FrameExtras, GameFrameSource } from '../screens/game-frame/GameFrame.tsx';
import type { CareerPort, GameSession } from './port.ts';

export type LiveFrame = gameFrame.GameFrame;

/** A new frame for the session; tasks belong to the boss when the user's seat is below head coach (S4). */
export function newFrame(session: GameSession, port: Pick<CareerPort, 'names' | 'liveSeat'>): LiveFrame {
  const names = port.names(session);
  const seat = port.liveSeat?.(session) ?? null;
  return gameFrame.frameForSession(session, { playerName: (id) => names.playerName(id), ownsTasks: seat === null });
}

/** The route source of the frame screens: views from the frame, commands back into it, then a redraw. */
export function frameSource(frame: LiveFrame, session: GameSession, port: Pick<CareerPort, 'names'>, redraw: () => void, done?: () => void): Required<Pick<GameFrameSource, 'extras'>> & GameFrameSource {
  const names = port.names(session);
  return {
    pregame: () => frame.view().pregame,
    halftime: () => frame.view().halftime,
    postgame: () => frame.view().postgame,
    send: (c: FrameCommand) => { frame.send(c as unknown as Parameters<LiveFrame['send']>[0]); redraw(); },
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
