// The head coach's room on the play (L3.4.1, I1.6.1, I8.2.2): what the seat team carries into a game from its
// locker room, read by the starter content port for each play. Every other team carries none of it and plays as
// before. Kept apart from the content port so the only things that read the team discipline layer are the foul
// hazards it names (L3.4.1 acceptance; career locker-room test).
import type { SimTeam } from '@gm/schema';

/** Game minutes from kickoff at a regulation period and clock (overtime continues past the fourth period). */
export function gameMinuteOf(period: number, clockTenths: number, periodLengthS: number): number {
  return ((period - 1) * periodLengthS + (periodLengthS - clockTenths / 10)) / 60;
}

/**
 * I1.6.1 and I8.2.2: the talks' focus z at a game minute. Each talk holds `z` at `fromGameMin` and falls linearly to
 * 0 by `untilGameMin`; before its start it adds nothing. Several talks add.
 */
export function talkFocusAt(talks: SimTeam['talkFocus'], gameMin: number): number {
  if (!talks) return 0;
  let z = 0;
  for (const t of talks) {
    if (gameMin < t.fromGameMin || gameMin >= t.untilGameMin) continue;
    z += t.z * (1 - (gameMin - t.fromGameMin) / (t.untilGameMin - t.fromGameMin));
  }
  return z;
}

/** L3.4.1: the offense team's false-start layer and the defense team's offside layer (absent: 1). */
export function presnapTeamTerms(offense: SimTeam | undefined, defense: SimTeam | undefined): { readonly offPresnap: number; readonly defPresnap: number } {
  return { offPresnap: offense?.teamDiscipline.offPresnap ?? 1, defPresnap: defense?.teamDiscipline.defPresnap ?? 1 };
}
