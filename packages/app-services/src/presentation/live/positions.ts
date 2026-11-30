// What each man on film is playing on a snap (O6.4.1 film list, F1, F12). The calls' player lists are in the
// content port's slot order (world season tick-content.ts: OFFENSE_ROLES, DEFENSE_ROLES, KICK_ROLES and
// RETURN_ROLES), and the kick and return kinds say which unit the slots make up. So slot index plus the call
// gives the real job: LT to RT, QB, X and Z; Mike, Will, Sam; on a punt the snapper, guards, tackles, gunners,
// wings, personal protector and punter; on a kickoff L5 to R5 and the kicker; on a punt return the rushers,
// jammers, wall men and returner (F12.1 to F12.6; the spots are tick-content's puntUnit, placeKickUnit,
// freeKickUnit, puntReturnUnit, kickBlockUnit and receivingUnit).
//
// The player's roster position settles the slots whose job depends on who stands there: the Y and H of an
// offense (tight end, slot receiver or fullback by personnel), a defensive back in a linebacker slot (nickel or
// dime), a nose tackle or an outside linebacker on the line of an odd front. Pure.
import type { PlayCalls } from '@gm/schema';

const OFFENSE = ['LT', 'LG', 'C', 'RG', 'RT', 'QB', 'RB', 'X', 'Z', 'Y', 'H'] as const;
const DEFENSE = ['LDE', 'LDT', 'RDT', 'RDE', 'Mike', 'Will', 'Sam', 'LCB', 'RCB', 'SS', 'FS'] as const;
const PUNT = ['LS', 'LG', 'RG', 'LT', 'RT', 'Gunner L', 'Gunner R', 'Wing L', 'Wing R', 'PP', 'P'] as const;
const PLACE_KICK = ['LS', 'LG', 'RG', 'LT', 'RT', 'LE', 'RE', 'Wing L', 'Wing R', 'H', 'K'] as const;
const FREE_KICK = ['L5', 'L4', 'L3', 'L2', 'L1', 'R1', 'R2', 'R3', 'R4', 'R5', 'K'] as const;
const PUNT_RETURN = ['L3', 'L2', 'L1', 'R1', 'R2', 'R3', 'Jammer L', 'Jammer R', 'Wall L', 'Wall R', 'PR'] as const;
const PUNT_BLOCK = ['L3', 'L2', 'L1', 'R1', 'R2', 'R3', 'Jammer L', 'Jammer R', 'Edge L', 'Edge R', 'PR'] as const;
const KICK_BLOCK = ['L1', 'R1', 'L2', 'R2', 'L3', 'R3', 'Edge L', 'R4', 'Edge R', 'Jumper', 'Deep'] as const;
const KICK_RETURN = ['Front 1', 'Front 2', 'Front 3', 'Front 4', 'Front 5', 'Upback 1', 'Upback 2', 'Upback 3', 'Upback 4', 'KR L', 'KR R'] as const;
const HANDS = ['Hands 1', 'Hands 2', 'Hands 3', 'Hands 4', 'Hands 5', 'Hands 6', 'Hands 7', 'Hands 8', 'Hands 9', 'Hands back', 'KR'] as const;

type Group = 'ol' | 'qb' | 'rb' | 'fb' | 'wr' | 'te' | 'dl' | 'nt' | 'lb' | 'db' | 'st' | null;
function groupOf(position: string | undefined): Group {
  switch ((position ?? '').toUpperCase()) {
    case 'T': case 'G': case 'C': case 'OT': case 'OG': case 'OL': return 'ol';
    case 'QB': return 'qb';
    case 'RB': case 'HB': case 'TB': return 'rb';
    case 'FB': return 'fb';
    case 'WR': return 'wr';
    case 'TE': return 'te';
    case 'DE': case 'DT': case 'DL': return 'dl';
    case 'NT': return 'nt';
    case 'OLB': case 'ILB': case 'MLB': case 'LB': return 'lb';
    case 'CB': case 'SS': case 'FS': case 'S': case 'DB': case 'NB': return 'db';
    case 'K': case 'P': case 'LS': return 'st';
    default: return null;
  }
}

function offenseLabel(i: number, g: Group): string {
  const base = OFFENSE[i]!;
  if (base === 'RB' && g === 'fb') return 'FB';
  if (base === 'Y') return g === 'wr' ? 'Slot 2' : g === 'rb' || g === 'fb' ? 'FB' : 'TE';
  if (base === 'H') return g === 'te' ? 'TE2' : g === 'rb' || g === 'fb' ? 'FB' : 'Slot';
  return base;
}

function defenseLabel(i: number, g: Group): string {
  const base = DEFENSE[i]!;
  if (i <= 3) {
    if (g === 'nt') return 'NT';
    if (g === 'lb') return base.startsWith('L') ? 'LOLB' : 'ROLB';
    return base;
  }
  if (i <= 6 && g === 'db') return base === 'Sam' ? 'Nickel' : 'Dime';
  return base;
}

/**
 * The job of each player the call sent, in the calls' order. `positionOf` gives a player's roster position (F1
 * codes); without one the slot's own name stands. A unit of other than eleven keeps the call's own labels.
 */
export function callPositions(call: PlayCalls['snapping'] | PlayCalls['opposing'], positionOf: (playerId: number) => string | undefined): string[] {
  const players = call.players;
  if (players.length !== OFFENSE.length) return players.map((p) => p.role);
  const table = (names: readonly string[]) => players.map((_, i) => names[i]!);
  switch (call.unit) {
    case 'offense': return players.map((p, i) => offenseLabel(i, groupOf(positionOf(p.playerId))));
    case 'defense': return players.map((p, i) => defenseLabel(i, groupOf(positionOf(p.playerId))));
    case 'kick':
      switch (call.kickKind) {
        case 'punt': return table(PUNT);
        case 'field_goal': case 'try_kick': return table(PLACE_KICK);
        default: return table(FREE_KICK);
      }
    case 'return':
      switch (call.returnKind) {
        case 'punt_return': return table(PUNT_RETURN);
        case 'punt_block': return table(PUNT_BLOCK);
        case 'field_goal_block': case 'try_block': return table(KICK_BLOCK);
        case 'hands_team': return table(HANDS);
        default: return table(KICK_RETURN);
      }
  }
}
