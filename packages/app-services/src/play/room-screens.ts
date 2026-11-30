// The career's room screens (audit item 8, part 7): what the one-on-one meeting screen, the demotion prompts, the
// team talks picker, the crisis panel and the captains panel show, and the commands their buttons send. Every
// command goes through the career year (talkTo, answerDemotion, queueTalks, halftimeTalk, takeCrisisAct,
// changeCaptains), so a press changes the world the next week reads; nothing here keeps state of its own.
// Hidden truth stays hidden (K9, MA-48): no trust, influence or score numbers reach a screen, only words,
// the captains' vote counts (public in a real vote) and the promise ledger.
import { bosses, crisis, gameday, players } from '@gm/career';
import { world as worldContent } from '@gm/football-content';
import type { loop } from '@gm/world';
import ROOM_TEXT from './room-text.json' with { type: 'json' };
import type { CareerYear } from './career-year.ts';
import type { MeetingView } from '../read-models/meeting/model.ts';
import { lockerRoomState, rosterStandings } from './locker-room.ts';
import { CAREER_PROMISE_TYPES, PROMISE_LEVEL, PROMISE_POSITIONS, roleOf, userSeat, type TalkOutcome, type TalkRequest } from './player-talks.ts';
import { playerGamesSince } from './participation.ts';

type LiveWorld = loop.LiveWorld;

// ------------------------------------------------------------------------------------------- words

const TEMPLATES = new Map<string, string>();
for (const f of [worldContent.CRISIS_TEXT_EN.crisis, worldContent.CRISIS_TEXT_EN.acts] as unknown as { templates: { key: string; default: string }[] }[]) {
  for (const t of f.templates) TEMPLATES.set(t.key, t.default);
}
const STRINGS = (ROOM_TEXT as { strings: Record<string, string> }).strings;

/** A content key the room screens show, in words: room-text.json, then the crisis templates (slots filled from `slots`). */
export function roomText(key: string, slots: Readonly<Record<string, string>> = {}): string {
  const direct = STRINGS[key];
  if (direct !== undefined) return direct;
  // A talk response: `players.talk.<type>.say.<approach>` or `.say.promise.<type>`.
  const say = /\.say\.(.+)$/.exec(key);
  if (say) return STRINGS[`say.${say[1]}`] ?? key;
  // A talk reply: `players.talk.<type>.<approach>.<band>` or `.declined`.
  const reply = /^players\.talk\.[a-z_]+\.(?:[a-z]+\.)?(good|neutral|bad|declined)$/.exec(key);
  if (reply) return STRINGS[`reply.${reply[1]}`] ?? key;
  const t = TEMPLATES.get(key);
  if (t !== undefined) return t.replace(/\{(\w+)\}/g, (_, k: string) => slots[k] ?? STRINGS[`slot.${k}`] ?? 'him');
  return key;
}

const nameOf = (world: LiveWorld, id: number): string => {
  const n = world.people.get(id)?.name;
  return n ? `${n.first} ${n.last}` : `#${id}`;
};

// ------------------------------------------------------------------------------------------- meeting

/** One player the user may hold a one-on-one with (his rung's reach, L1.5.2), for the meeting screen's picker. */
export interface TalkablePlayer { readonly personId: number; readonly name: string; readonly roleKey: string; readonly unit: string }

/** The roster players the user's seat may talk to: everyone for a head coach, his side for a coordinator. */
export function talkablePlayers(y: CareerYear): TalkablePlayer[] {
  const world = y.world;
  if (world.userPersonId === null) return [];
  const seat = userSeat(world, y.seatTeamId);
  return rosterStandings(world, y.seatTeamId)
    .filter((p) => seat.rung !== 'coordinator' || seat.side === null || p.unit === seat.side)
    .map((p) => ({ personId: p.id, name: nameOf(world, p.id), roleKey: `role.${roleOf(p)}`, unit: p.unit }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.personId - b.personId);
}

/**
 * The meeting view a career offers: the read model with only the responses the career can hold (no delegated talks
 * yet, and promises only of the types the career judges, `CAREER_PROMISE_TYPES`). Null with no user in the world.
 */
export function careerMeeting(y: CareerYear, subjectId: number | null): (MeetingView & { readonly promiseStart: PromiseStart | null; readonly rosterRoles: readonly string[] }) | null {
  if (y.world.userPersonId === null) return null;
  const roster = new Set(y.world.rosters.get(y.seatTeamId) ?? []);
  const id = subjectId !== null && roster.has(subjectId) ? subjectId : null;
  const v = y.meeting(id);
  return {
    ...v,
    promiseStart: id === null ? null : promiseStart(y, id),
    rosterRoles: id !== null && y.inRosterMeeting ? bosses.PREDICTED_ROLES : [],
    subjects: v.subjects.map((s) => ({
      ...s, responses: s.responses.filter((r) => r.approach !== 'delegate' && (r.promiseType === null || promiseOffered(y, r.promiseType as players.PromiseType))),
    })),
  };
}

/** A promise type the career judges at this seat's level (speak-to-GM pro only, redshirts college only). */
function promiseOffered(y: CareerYear, t: players.PromiseType): boolean {
  const only = PROMISE_LEVEL[t];
  return CAREER_PROMISE_TYPES.includes(t) && (!only || only === y.level);
}

/**
 * Where the meeting screen's promise sizes start (L1.3.1 usage promises): his own numbers in his team's last game,
 * at least one step of each control (5 points of snap share, one touch or target), over one game, at the position
 * he is listed at. The user sets the real sizes; nothing here is a chosen default.
 */
export interface PromiseStart {
  readonly snapPct: number;
  readonly touches: number;
  readonly targets: number;
  readonly games: number;
  readonly position: string;
  readonly positions: readonly string[];
}

/** Snap share steps on the meeting screen, in points. */
export const SNAP_PCT_STEP = 5;

export function promiseStart(y: CareerYear, playerId: number): PromiseStart {
  const last = playerGamesSince(y.world, y.seatTeamId, playerId, null).at(-1);
  const slot = rosterStandings(y.world, y.seatTeamId).find((p) => p.id === playerId)?.slot ?? 'QB';
  return {
    snapPct: Math.min(100, Math.max(SNAP_PCT_STEP, Math.round(((last?.snapShare ?? 0) * 100) / SNAP_PCT_STEP) * SNAP_PCT_STEP)),
    touches: Math.max(1, last?.touches ?? 0), targets: Math.max(1, last?.targets ?? 0), games: 1,
    position: PROMISE_POSITIONS.includes(slot) ? slot : PROMISE_POSITIONS[0]!, positions: PROMISE_POSITIONS,
  };
}

/** A usage promise's size as the meeting screen sends it: snap share in points, touches or targets a game, a position. */
export interface PromiseSize { readonly games?: number; readonly snapPct?: number; readonly perGame?: number; readonly position?: string }

/** The talk a meeting response id names (`type:approach` or `type:promise:<promise type>`), or null. */
export function talkRequestOf(playerId: number, responseId: string, size?: PromiseSize): TalkRequest | null {
  const parts = responseId.split(':');
  const typeId = parts[0];
  if (!typeId) return null;
  if (parts[1] === 'promise' && parts[2]) {
    const type = parts[2] as players.PromiseType;
    const measure: players.PromiseMeasure = type === 'snap_share' ? { games: size?.games ?? 1, threshold: (size?.snapPct ?? 0) / 100 }
      : type === 'touches' || type === 'targets' ? { games: size?.games ?? 1, threshold: size?.perGame ?? 0 }
        : type === 'position' ? { games: size?.games ?? 1, ...(size?.position ? { position: size.position } : {}) } : {};
    return { playerId, typeId, approach: 'direct', promise: { type, measure } };
  }
  const a = parts[1];
  if (a === 'direct' || a === 'supportive' || a === 'challenging') return { playerId, typeId, approach: a };
  return null;
}

/** The last talk's outcome in words, for the meeting screen's reply line. */
export function talkOutcomeText(o: TalkOutcome): string {
  const reply = roomText(o.replyKey);
  return o.promise ? `${reply} Promise made: ${promiseWords(o.promise)}.` : reply;
}

/** What a promise says, in words, with when it is judged. */
export function promiseWords(p: players.LedgerPromise): string {
  const m = p.measure;
  const over = `over his team's next ${m.games === 1 ? 'game' : `${m.games} games`}`;
  switch (p.type) {
    case 'start': return `he starts, judged by ${p.due.seasonYear} day ${p.due.dayIndex}`;
    case 'snap_share': return `${Math.round((m.threshold ?? 0) * 100)}% of the snaps on his side of the ball ${over}`;
    case 'touches': return `${m.threshold} touches a game (carries and catches) ${over}`;
    case 'targets': return `${m.threshold} targets a game ${over}`;
    case 'position': return `he lines up at ${roomText(`position.${m.position}`)} on at least half his snaps ${over}`;
    case 'compete': return 'a chance to compete: first-team reps in at least two practices of his next practice week';
    case 'speak_to_gm': return `you raise him with the general manager in the roster meeting by ${p.due.seasonYear} day ${p.due.dayIndex}`;
    case 'redshirt': return `he keeps his redshirt: no more regular-season games this season than the redshirt line`;
    case 'no_redshirt': return `he plays past the redshirt line this regular season`;
    case 'hear_first': return 'he hears any role change from you first, before the depth chart posts';
    default: return roomText(`promise.${p.type}`);
  }
}

// ------------------------------------------------------------------------------------------- demotions

export interface DemotionRow {
  readonly playerId: number; readonly name: string; readonly fromKey: string; readonly toKey: string;
  readonly duringGame: boolean; readonly starterReturned: boolean;
}
export const DEMOTION_CHOICES: readonly players.DemotionChoice[] = ['tell_now', 'position_coach', 'say_nothing'];

export function demotionRows(y: CareerYear): DemotionRow[] {
  return y.demotions().map((d) => ({
    playerId: d.playerId, name: nameOf(y.world, d.playerId), fromKey: `role.${d.fromRole}`, toKey: `role.${d.toRole}`,
    duringGame: d.duringGame, starterReturned: d.starterReturned,
  }));
}

// ------------------------------------------------------------------------------------------- room panels

export interface RoomPanels {
  readonly talks: {
    readonly pregame: string | null; readonly postgame: string | null;
    readonly pregameThemes: readonly string[]; readonly postgameTones: readonly string[];
    /** A seat game on the console is at halftime: the halftime talk can be given now (I8.2.2). */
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
    /** The roster, for a veto's replacement or an appointed list. */
    readonly roster: readonly { readonly id: number; readonly name: string; readonly unit: string }[];
    readonly meetings: readonly { readonly season: number; readonly week: number; readonly streak: number }[];
  };
}

export function roomPanels(y: CareerYear): RoomPanels | null {
  const world = y.world;
  if (world.userPersonId === null) return null;
  const room = y.lockerRoom();
  const caps = y.captains();
  const session = y.season.openSession;
  const halftimeOpen = !!session && !session.final && (session.atHalftime || session.halftime) && session.halftimeTalkGiven === null;
  const subjectsOf = (ids: readonly number[]) => ids.map((id) => ({ id, name: nameOf(world, id) }));
  const crises = y.crisisOptions().map((c) => {
    const open = room.openCrises.find((x) => x.id === c.crisisId);
    const subj = subjectsOf(open?.subjectIds ?? []);
    const slots = { subject: subj[0]?.name ?? 'the player' };
    const taken = new Set(openActs(world, y.seatTeamId, c.crisisId));
    return {
      crisisId: c.crisisId, title: roomText(`crisis.${c.typeId}.title`, slots), stage: open ? roomText(`crisis.${c.typeId}.${open.stageId}`, slots) : '',
      public: open?.public ?? false, subjects: subj,
      acts: c.acts.map((a: crisis.OfferedAct) => ({ actId: a.act.id, label: roomText(a.act.labelKey, slots), detail: roomText(a.act.detailKey, slots), ask: a.mode === 'ask', taken: taken.has(a.act.id) })),
    };
  });
  const st = rosterStandings(world, y.seatTeamId);
  return {
    talks: {
      pregame: room.queued.pregame, postgame: room.queued.postgame,
      pregameThemes: gameday.PREGAME_THEMES, postgameTones: gameday.allowedTones(false, false), halftimeOpen,
      recent: room.talks.slice(-5).reverse().map((t) => ({ gameId: t.gameId, pregame: t.pregame, halftime: t.halftime?.theme ?? null, postgame: t.postgame })),
    },
    crises, closedCrises: room.history.length,
    captains: {
      season: caps.season, method: caps.method, mayChange: caps.mayChange,
      list: caps.captains.map((c) => ({ id: c.id, name: nameOf(world, c.id), unit: c.unit, votes: c.votes })),
      roster: st.map((p) => ({ id: p.id, name: nameOf(world, p.id), unit: p.unit })).sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id),
      meetings: caps.meetings.map((m) => ({ season: m.season, week: m.week, streak: m.streak })),
    },
  };
}

/** The acts the user already took on an open crisis (the crisis log keeps them). */
function openActs(world: LiveWorld, _teamId: number, crisisId: number): readonly string[] {
  return lockerRoomState(world).crisis.open.find((c) => c.id === crisisId)?.actIds ?? [];
}

/** A career refusal in its own words, without the module prefix, as a sentence. */
export function refusalText(e: unknown): string {
  const m = e instanceof Error ? e.message.replace(/^[a-z ]+: /, '') : String(e);
  return `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? '' : '.'}`;
}

/** What a room panel button asks for. */
export type RoomCommand =
  | { readonly kind: 'queuePregame'; readonly theme: string | null }
  | { readonly kind: 'queuePostgame'; readonly tone: string | null }
  | { readonly kind: 'halftimeTalk'; readonly theme: string }
  | { readonly kind: 'crisisAct'; readonly crisisId: number; readonly actId: string }
  | { readonly kind: 'vetoCaptain'; readonly out: number; readonly in: number }
  | { readonly kind: 'appointCaptains'; readonly ids: readonly number[] };

/**
 * Runs one room command on the career year. Returns the line the panel shows: what was done, or why it was refused
 * (the career's own refusal, in its words). A crisis act targets the crisis's subjects (a private talk is with them).
 */
export function runRoomCommand(y: CareerYear, c: RoomCommand): { readonly ok: boolean; readonly line: string } {
  try {
    switch (c.kind) {
      case 'queuePregame': y.queueTalks({ pregame: c.theme as gameday.PregameTheme | null }); return { ok: true, line: c.theme ? `Pregame talk set: ${roomText(`pregame.${c.theme}`)}.` : 'No pregame talk: a captain or coordinator will speak.' };
      case 'queuePostgame': y.queueTalks({ postgame: c.tone as gameday.PostgameTone | null }); return { ok: true, line: c.tone ? `Postgame tone set: ${roomText(`postgame.${c.tone}`)}.` : 'No postgame talk.' };
      case 'halftimeTalk': y.halftimeTalk(c.theme as gameday.PregameTheme); return { ok: true, line: `Halftime talk given: ${roomText(`pregame.${c.theme}`)}.` };
      case 'crisisAct': {
        const open = y.lockerRoom().openCrises.find((x) => x.id === c.crisisId);
        const r = y.takeCrisisAct(c.crisisId, { actId: c.actId, targetIds: open?.subjectIds ?? [] });
        return { ok: true, line: `Done. ${r.applied} of ${r.orders} consequences took effect now; the rest follow through the week.` };
      }
      case 'vetoCaptain': y.changeCaptains({ method: 'vote_with_veto', out: c.out, in: c.in }); return { ok: true, line: 'Veto made. The room will remember it.' };
      case 'appointCaptains': y.changeCaptains({ method: 'appoint', ids: c.ids }); return { ok: true, line: 'Captains appointed. The room will remember it.' };
    }
  } catch (e) {
    return { ok: false, line: refusalText(e) };
  }
}
