// @gm/app-ui, people screens (G-72): player card, roster, staff, coach card, locker room, owner and
// general manager. The integrator adds the routes to the shell's route table:
// `putAll(peopleRoutes(s.people))` in buildRoutes (CR-G72-4).
import { createElement } from 'react';
import { screenById, type RouteEntry, type RouteTable } from '../../shell/index.ts';
import { CoachCardScreen, LockerRoomScreen, OwnerLive, OwnerScreen, PlayerCardScreen, RosterScreen, StaffScreen } from './PeopleScreens.tsx';
import { CARD_TABS, type CardTab, type PeopleIntent, type TextOf, type UiCard, type UiCoachCard, type UiLockerRoom, type UiOwner, type UiRoster, type UiStaff } from './view.ts';

export * from './PeopleScreens.tsx';
export * from './view.ts';
export * from './room-view.ts';
export { RoomPanels } from './RoomPanels.tsx';
import type { RoomIntent, UiRoomPanels } from './room-view.ts';

export const PEOPLE_SCREEN_IDS = {
  player: 'team.player', roster: 'team.roster', staff: 'people.staff', coach: 'people.coach', lockerRoom: 'people.locker_room', owner: 'people.owner',
} as const;

/** What the host supplies: the current read models for the user's club, a text lookup and a sink for intents. */
export interface PeopleHost {
  card(personId: number): UiCard | null;
  roster(): UiRoster | null;
  staff(): UiStaff | null;
  coach(personId: number): UiCoachCard | null;
  lockerRoom(): UiLockerRoom | null;
  owner(): UiOwner | null;
  text?: TextOf;
  name?(personId: number): string;
  dispatch(intent: PeopleIntent): void;
  /** The locker room's talks picker, crisis panel and captains panel (career only). */
  room?(): UiRoomPanels | null;
  /** The line the last panel press left: what was done, or why it was refused. */
  roomLine?(): string | null;
  roomDispatch?(intent: RoomIntent): void;
}

/** A path, or a registry id of a screen with no route parameters, as a path; else null. */
export function toPath(to: string): string | null {
  if (to.startsWith('/')) return to;
  const s = screenById(to);
  return s && !s.route.includes(':') ? s.route : null;
}

const isTab = (s: string | undefined): s is CardTab => !!s && (CARD_TABS as readonly string[]).includes(s);
const idParam = (v: string | undefined): number => (v && /^\d+$/.test(v) ? Number(v) : -1);

export function peopleRoutes(host: PeopleHost): RouteTable {
  const text = host.text ?? ((k: string) => k);
  const sink = (navigate: (to: string) => void) => (i: PeopleIntent) => {
    // A one-on-one asked for from a player card opens the meeting screen on him (O4.4.2).
    const path = i.kind === 'open' ? toPath(i.to) : i.kind === 'meeting' && i.subjectKey === 'meeting.one_on_one' ? `/people/meeting?person=${i.personId}` : null;
    if (path) navigate(path); else host.dispatch(i);
  };
  const player: RouteEntry = {
    render: (p) => createElement(PlayerCardScreen, {
      view: host.card(idParam(p.location.params.playerId)), tab: isTab(p.location.view.tab) ? p.location.view.tab : 'overview', readOnly: p.readOnly, text,
      onTab: (tab) => p.setView({ ...p.location.view, tab }), onIntent: sink(p.navigate),
    }),
  };
  return {
    [PEOPLE_SCREEN_IDS.player]: player,
    [PEOPLE_SCREEN_IDS.roster]: { render: (p) => createElement(RosterScreen, { view: host.roster(), text, onIntent: sink(p.navigate) }) },
    [PEOPLE_SCREEN_IDS.staff]: { render: (p) => createElement(StaffScreen, { view: host.staff(), text, onIntent: sink(p.navigate) }) },
    [PEOPLE_SCREEN_IDS.coach]: { render: (p) => createElement(CoachCardScreen, { view: host.coach(idParam(p.location.params.personId)), text, readOnly: p.readOnly, onIntent: sink(p.navigate) }) },
    [PEOPLE_SCREEN_IDS.lockerRoom]: {
      render: (p) => createElement(LockerRoomScreen, {
        view: host.lockerRoom(), text, ...(host.name ? { names: host.name } : {}), onIntent: sink(p.navigate),
        ...(host.room && host.roomDispatch ? { room: host.room(), roomLine: host.roomLine?.() ?? null, readOnly: p.readOnly, onRoom: (i: RoomIntent) => host.roomDispatch!(i) } : {}),
      }),
    },
    [PEOPLE_SCREEN_IDS.owner]: { render: (p) => createElement(OwnerLive, { load: () => host.owner(), text, readOnly: p.readOnly, onIntent: sink(p.navigate) }) },
  };
}

// Delegation (O4.3.2) and meetings with the staff one-on-one (O4.4.2): routes in work-routes.ts.
export * from './work-view.ts';
export { DelegationScreen, MeetingScreen, type DelegationScreenProps, type MeetingScreenProps } from './WorkScreens.tsx';
export { peopleWorkRoutes, PEOPLE_WORK_SCREEN_IDS, type PeopleWorkHost } from './work-routes.ts';
