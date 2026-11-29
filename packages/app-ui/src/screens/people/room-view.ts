// The locker room's command panels (audit item 8, part 7): the team talks picker (I1.6.1, I8.2.2, I10.2.1), the
// crisis panel (L9.3.1) and the captains panel (L2.2.1). The host fills these from the career year and turns each
// intent into a career command; the panels keep no state and show no hidden value (trust and influence stay hidden).
export interface UiRoomPanels {
  readonly talks: {
    readonly pregame: string | null; readonly postgame: string | null;
    readonly pregameThemes: readonly string[]; readonly postgameTones: readonly string[];
    readonly halftimeOpen: boolean;
    readonly recent: readonly { readonly gameId: number; readonly pregame: string; readonly halftime: string | null; readonly postgame: string }[];
  };
  readonly crises: readonly {
    readonly crisisId: number; readonly title: string; readonly stage: string; readonly public: boolean; readonly subjects: readonly { readonly id: number; readonly name: string }[];
    readonly acts: readonly { readonly actId: string; readonly label: string; readonly detail: string; readonly ask: boolean; readonly taken: boolean }[];
  }[];
  readonly closedCrises: number;
  readonly captains: {
    readonly season: number | null; readonly method: string | null; readonly mayChange: boolean;
    readonly list: readonly { readonly id: number; readonly name: string; readonly unit: string; readonly votes: number }[];
    readonly roster: readonly { readonly id: number; readonly name: string; readonly unit: string }[];
    readonly meetings: readonly { readonly season: number; readonly week: number; readonly streak: number }[];
  };
}

export type RoomIntent =
  | { readonly kind: 'queuePregame'; readonly theme: string | null }
  | { readonly kind: 'queuePostgame'; readonly tone: string | null }
  | { readonly kind: 'halftimeTalk'; readonly theme: string }
  | { readonly kind: 'crisisAct'; readonly crisisId: number; readonly actId: string }
  | { readonly kind: 'vetoCaptain'; readonly out: number; readonly in: number }
  | { readonly kind: 'appointCaptains'; readonly ids: readonly number[] };
