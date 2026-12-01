// Team hub sources for the career root (handoff item 2c, O1.2, O4): the route sources of the team screens,
// fed from the season's generated world through the observer (G-27). Each hub keeps its sources in its own
// file under app-root/sources, so the career root registers a hub with one line.
//
// Fed now: roster and player card (people read models over the seat team's observed world). The people host
// serves the other people screens too (staff, coach card, locker room, owner), since one source binds all six.
// Cap sheet (pro): the world's player contracts through play.seatCapView. Staff job ids read as catalogue titles through the host's text lookup.
// Depth chart: the standard units and the staff's opening chart over the world roster, saved in the world (play team-depth).
// Roster moves, the practice planner and the recruiting board read the career year's desks (team-moves.ts).
// The draft room and free agency take the user's offseason lists in the window (offseason.ts). Health, the player designer and the coaching school: people-tools.ts.
// Also bound here, from the same seat: the glossary and the decision log (review.ts). The settings screen is fed by
// the career root from the app's settings store (settings.ts).
import { people as peopleModels, play, type observer } from '@gm/app-services';
import type { RouteSources } from '../../routes.ts';
import type { CapHost } from '../../screens/cap/index.ts';
import type { CapUi } from '../../screens/cap/view.ts';
import type { CutdownHost, CutdownUi } from '../../screens/cutdown/index.ts';
import type { DepthChartHost } from '../../screens/depth-chart/index.ts';
import type { DepthChartUi, UiRosterCard } from '../../screens/depth-chart/view.ts';
import type { PeopleHost, PeopleWorkHost } from '../../screens/people/index.ts';
import type { UiDelegation, UiMeeting } from '../../screens/people/work-view.ts';
import type { UiRoomPanels } from '../../screens/people/room-view.ts';
import type { UiCard, UiCoachCard, UiLockerRoom, UiOwner, UiOwnerOffice, UiRoster, UiStaff } from '../../screens/people/view.ts';
import type { CareerPort, SeatWorld } from '../port.ts';
import { reviewSources, type ReviewSources } from './review.ts';
import { practiceSourceFor, recruitingHostFor, rosterMovesHostFor } from './team-moves.ts';
import { staffWorkSource } from './staff-work.ts';
import { draftCircuitHostFor, draftRoomHostFor, freeAgencyHostFor } from './offseason.ts';
import { peopleToolSources, type PeopleToolSources } from './people-tools.ts';

export type TeamSources = Pick<RouteSources, 'people' | 'cap' | 'peopleWork' | 'cutdown' | 'depthChart' | 'rosterMoves' | 'practice' | 'recruiting' | 'draftRoom' | 'draftCircuit' | 'freeAgency' | 'staffWork'> & ReviewSources & Partial<PeopleToolSources>;

/**
 * The seat's observed world, built again only when the world moved: a pass ran, or a roster move rewrote the
 * seat club's roster or anyone's roster lists (both are replaced, never changed in place, league-rosters.ts LR-01).
 */
function observedOnce(seat: SeatWorld): () => observer.ObservedWorld {
  let w: observer.ObservedWorld | null = null;
  let at: readonly unknown[] = [];
  return () => {
    const now = play.rosterMarks(seat.world, seat.teamId);
    if (!w || now.some((x, i) => x !== at[i])) { w = play.seatObservedWorld(seat.world, seat.teamId, seat.userPersonId); at = now; }
    return w;
  };
}

/** The people host over the seat's observed world. Intents other than opening a screen have no command yet. */
export function peopleHostFor(seat: SeatWorld, onChange?: () => void): PeopleHost {
  const world = observedOnce(seat);
  const club = seat.teamId;
  const coachId = seat.userPersonId;
  return {
    // The limits in force when read: the 90-man offseason roster until the cut, then the 53 and the practice squad (C5.1.1).
    roster: () => peopleModels.buildRosterTable(world(), club, { limits: play.worldRosterLimits(seat.world, seat.leagueRules, seat.level) }) as UiRoster,
    card: (personId) => (personId > 0 ? (peopleModels.buildPlayerCard(world(), club, personId, {}, { coachId }) as unknown as UiCard | null) : null),
    staff: () => peopleModels.buildStaff(world(), club) as unknown as UiStaff,
    coach: (personId) => (personId > 0 ? (peopleModels.buildCoachCard(world(), club, personId) as unknown as UiCoachCard | null) : null),
    lockerRoom: () => (coachId === null ? null : (peopleModels.buildLockerRoom(world(), club, coachId) as unknown as UiLockerRoom)),
    owner: () => ({ ...(peopleModels.buildOwnerView(world(), club) as unknown as UiOwner), office: officeOf(seat) }),
    name: (personId) => {
      const p = seat.world.people.get(personId) as { name?: { first?: string; last?: string; suffix?: string | null } } | undefined;
      return peopleModels.displayName(p?.name, personId);
    },
    // Content keys the screens show through the host: staff job ids read as their catalogue titles.
    text: (key) => peopleModels.jobTitle(key) ?? play.roomText(key),
    // Owner meetings and requests run on the seat world (L5.1.2, L5.1.3). Re-evaluation, notes and meeting
    // requests are world commands the career root does not run yet.
    dispatch: (i) => {
      if (i.kind === 'ownerAnswer') play.answerOwnerItem(seat.world, i.itemId, i.answer as Parameters<typeof play.answerOwnerItem>[2]);
      else if (i.kind === 'ownerRespond') play.respondToOwner(seat.world, i.response as Parameters<typeof play.respondToOwner>[1]);
      else if (i.kind === 'ownerAsk') play.askOwner(seat.world, i.item as Parameters<typeof play.askOwner>[1]);
    },
    ...roomHostFor(seat, onChange),
  };
}

/** The owner office of the user's head chair, with names read from the world (null below head coach). */
function officeOf(seat: SeatWorld): UiOwnerOffice | null {
  const v = play.ownerOfficeView(seat.world);
  if (!v) return null;
  const name = (id: number | null): string | null => {
    if (id === null) return null;
    const p = seat.world.people.get(id) as { name?: { first?: string; last?: string; suffix?: string | null } } | undefined;
    return peopleModels.displayName(p?.name, id);
  };
  return {
    bossName: name(v.bossPersonId) ?? '', bossKind: v.bossKind, cadence: v.cadence, nextMeetingWeek: v.nextMeetingWeek, standing: v.standing,
    meeting: v.meeting ? {
      id: v.meeting.id, review: v.meeting.review, ask: v.meeting.ask ? { item: v.meeting.ask.item, outcome: v.meeting.ask.outcome, reason: v.meeting.ask.reason } : null,
      items: v.meeting.items.map((it) => ({ itemId: it.itemId, kind: it.kind, gameId: it.gameId, answer: it.answer })),
    } : null,
    asks: v.asks.map((a) => ({ item: a.item, costUsd: a.costCents === null ? null : a.costCents / 100, available: a.available, band: a.band })),
    unreturnedGrants: v.unreturnedGrants,
    promises: v.promises.map((x) => ({ id: x.id, kind: x.kind, subjectName: name(x.subjectPersonId), status: x.status })),
    seasonRequests: v.seasonRequests.map((h) => ({ kind: h.kind, key: h.key })),
    request: v.request ? { id: v.request.id, kind: v.request.kind, subjectName: name(v.request.subjectPersonId) } : null,
    answers: v.answers, responses: v.responses, learned: v.learned.map((l) => l.text),
    history: v.history.map((h) => ({ kind: h.kind, key: h.key, because: h.because })),
  };
}

/** The cap sheet over the world's player contracts (pro only; college budgets have no live store yet). Moves have no command yet. */
export function capHostFor(seat: SeatWorld): CapHost | null {
  if (seat.level !== 'pro') return null;
  let v: CapUi | null | undefined;
  return {
    view: () => (v === undefined ? (v = play.seatCapView(seat.world, seat.teamId, seat.leagueRules, seat.level) as unknown as CapUi | null) : v),
    // Release and trade-shop are roster engine commands (G-15) the career root does not run yet.
    dispatch: () => undefined,
  };
}

/**
 * Delegation over the seat club's staff chart, settings saved in the world's system state. Player meetings
 * and staff one-on-ones need the promise ledger and agendas the save does not keep yet, so they stay empty.
 */
export function peopleWorkHostFor(seat: SeatWorld, onChange?: () => void): PeopleWorkHost {
  const args = [seat.world, seat.teamId, seat.level, seat.userPersonId] as const;
  const year = seat.year;
  let line: string | null = null;
  return {
    delegation: () => play.seatDelegation(...args) as unknown as UiDelegation | null,
    previewDelegation: (draft) => play.seatDelegation(...args, draft as never) as unknown as UiDelegation | null,
    // One-on-one talks and promises (L1.2, L1.3) run on the career year; a quick start has none.
    meeting: (personId) => (year ? (play.careerMeeting(year, personId) as unknown as UiMeeting | null) : null),
    staffTalk: () => null,
    staffList: () => (play.seatDelegationInputs(...args)?.staff ?? []).map((s) => ({ personId: s.personId, name: s.name })),
    ...(year ? {
      players: () => play.talkablePlayers(year),
      demotions: () => play.demotionRows(year),
      lastLine: () => line,
    } : {}),
    text: (key) => peopleModels.jobTitle(key) ?? play.roomText(key),
    dispatch: (i) => {
      if (i.kind === 'preset') play.saveSeatDelegation(...args, { preset: i.preset });
      else if (i.kind === 'saveDelegation') play.saveSeatDelegation(...args, { assignments: i.assignments as never });
      else if (i.kind === 'say' && year) {
        const req = play.talkRequestOf(i.personId, i.responseId, i.size);
        try { line = req ? play.talkOutcomeText(year.talkTo(req)) : 'That answer is not one you can give.'; } catch (e) { line = refusal(e); }
      } else if (i.kind === 'answerDemotion' && year) {
        try { year.answerDemotion(i.playerId, i.choice); line = `Done: ${play.roomText(`demotion.${i.choice}`).toLowerCase()}.`; } catch (e) { line = refusal(e); }
      } else if (i.kind === 'raiseInMeeting' && year) {
        try { year.raiseInRosterMeeting(i.personId, i.predicted as never); line = `Raised in the roster meeting as ${play.roomText(`roster.role.${i.predicted}`).toLowerCase()}.`; } catch (e) { line = refusal(e); }
      } else return;
      onChange?.();
    },
  };
}

const refusal = (e: unknown): string => play.refusalText(e);

/** The locker room's talks picker, crisis panel and captains panel over the career year (none on a quick start). */
export function roomHostFor(seat: SeatWorld, onChange?: () => void): Pick<PeopleHost, 'room' | 'roomLine' | 'roomDispatch'> {
  const year = seat.year;
  if (!year) return {};
  let line: string | null = null;
  return {
    room: () => play.roomPanels(year) as UiRoomPanels | null,
    roomLine: () => line,
    roomDispatch: (i) => { line = play.runRoomCommand(year, i).line; onChange?.(); },
  };
}

/**
 * The user's depth chart over the seat club's world roster (M2): the saved chart, else the staff's opening chart.
 * Each accepted edit is saved in the world and handed to the season session for the next game; a refusal is shown.
 */
export function depthChartHostFor(seat: SeatWorld, onChange?: () => void): DepthChartHost | null {
  const ruleSetId = seat.ruleSetId;
  if (!ruleSetId) return null;
  let refusal: string | null = null;
  return {
    view: () => play.seatDepthView(seat.world, seat.teamId, seat.level, ruleSetId) as unknown as DepthChartUi,
    roster: () => play.seatDepthInput(seat.world, seat.teamId, seat.level, ruleSetId).cards as readonly UiRosterCard[],
    lastRefusal: () => refusal,
    dispatch: (i) => {
      refusal = play.editSeatDepth(seat.world, seat.teamId, seat.level, ruleSetId, i);
      if (refusal === null) {
        // Keep the coach's submitted game-day list for the coming game (roster moves) beside the edited chart.
        const list = seat.year ? play.submittedList(seat.year, seat.teamId) : null;
        seat.setDepthChart?.({ ...play.seatDepthOf(seat.world, seat.teamId), actives: list ? [...list.actives] : null });
      }
      onChange?.();
      return refusal;
    },
  };
}

const made = new WeakMap<CareerPort, TeamSources>();

/** The team hub's route sources for this career (made once per career); none on a quick start, which has no generated world. */
export function teamSources(port: CareerPort, onChange?: () => void): TeamSources {
  let s = made.get(port);
  if (!s) {
    const seat = port.seatWorld?.() ?? null;
    const capHost = seat ? capHostFor(seat) : null;
    const cutdown = seat ? cutdownHostFor(seat, onChange) : null;
    const depthHost = seat ? depthChartHostFor(seat, onChange) : null;
    const movesHost = seat ? rosterMovesHostFor(seat, onChange) : null;
    const practice = seat ? practiceSourceFor(seat) : null;
    const recruiting = seat ? recruitingHostFor(seat, onChange) : null;
    const draftRoom = seat ? draftRoomHostFor(seat, onChange) : null;
    const draftCircuit = seat ? draftCircuitHostFor(seat, onChange) : null;
    const freeAgency = seat ? freeAgencyHostFor(seat, onChange) : null;
    // The staff work week (S3.1.1): the user's duty list and film desk forms, read from the career year every call.
    const year = seat?.year ?? null;
    const staffWork = year ? staffWorkSource(() => year.staffWorkContext(), onChange) : null;
    s = seat ? {
      people: peopleHostFor(seat, onChange), peopleWork: peopleWorkHostFor(seat, onChange), ...(capHost ? { cap: capHost } : {}), ...(cutdown ? { cutdown } : {}), ...(depthHost ? { depthChart: depthHost } : {}),
      ...(movesHost ? { rosterMoves: movesHost } : {}), ...(practice ? { practice } : {}), ...(recruiting ? { recruiting } : {}),
      ...(draftRoom ? { draftRoom } : {}), ...(draftCircuit ? { draftCircuit } : {}), ...(freeAgency ? { freeAgency } : {}), ...(staffWork ? { staffWork } : {}), ...reviewSources(seat), ...peopleToolSources(seat, onChange),
    } : {};
    made.set(port, s);
  }
  return s;
}

/**
 * The cutdown desk over the career year (M6.4, L5.2.1): the seat club's roster against its limit with the
 * staff's observed grades, who decides the cut, and the user's keep and release orders. The orders live in the
 * career year and go into the save with it at the next step.
 */
export function cutdownHostFor(seat: SeatWorld, onChange?: () => void): CutdownHost | null {
  const year = seat.year;
  if (!year) return null;
  const view = (): CutdownUi | null => play.cutdownView({ world: year.world, teamId: seat.teamId, userPersonId: seat.userPersonId, level: seat.level, leagueRules: seat.leagueRules }, year.cutdown, year.scouting) as unknown as CutdownUi;
  return {
    view,
    dispatch: (i) => { if (play.applyCutdownCommand(year.cutdown, seat.teamId, i)) onChange?.(); },
  };
}
