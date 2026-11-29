// The game-day frame host (G-62 composition): one per game the user's team plays. It runs the career gameday
// state machines around the live GameCallingSession: the pregame timeline (I1.1.1) until kickoff, halftime
// (I8.2) when the second half is about to start, and the postgame (I10) after the final. Each frame command
// changes this state, and the parts that reach the game do so here: kickoff waits for the pregame, the plan and
// call sheet lock at kickoff, the clock stops for halftime until it ends, and the postgame box score is the
// stat credits of the plays (P3.1.1). Talk effects, halftime items and postgame effects are kept on the frame
// for the career year and the locker room to apply (the room work in PR 466/497 plugs in here).
// Rule values come from the rule set and the league file by key (GameDayRules). The weekly officiating review cap has
// no rule key: it is a league operations practice, not a playing rule, and its sources conflict (9 on the league's
// performance-evaluation page, 10 in ESPN 2025 and 2017; research/gameday-unkeyed-rules-2026-11-29.md item 6), so it
// stays UNKEYED (Conflict).
import { gameday } from '@gm/career';
import { stats } from '@gm/engine-game';
import { resolveRuleSet, leagueNumbers } from '@gm/rules-data';
import type { GameDeps, PlayRecord, Side } from '@gm/schema';
import type { GameFrameCommand } from '../../commands/game-frame/index.ts';
import { drawCall, IN_GAME_BOX, reachableCalls } from '../../commands/game-calling/in-game.ts';
import type { ConsoleState } from '../../commands/game-calling/console.ts';
import type { SheetEntry, Unit } from '../../commands/game-calling/sheet.ts';
import { halftimeView, postgameView, pregameView, type HalftimeViewData, type PostgameViewData, type PregameViewData } from './index.ts';

/**
 * The one `GameDayRules` value with no rule key: plays a head coach may send the league's officiating desk a week.
 * Conflict (league page 9, ESPN 10); the league's own page is used until the Policy Manual settles it.
 */
export const UNKEYED = { officiatingReviewMaxPlays: 9 } as const;

/** GameDayRules of a rule set, read by key from the rule set and the level's league file. */
export function gameDayRulesOf(ruleSetId: string): gameday.GameDayRules {
  const rs = resolveRuleSet(ruleSetId);
  const pro = rs.level === 'pro';
  const lg = leagueNumbers(pro ? 'pro' : 'college');
  const n = (k: string): number | null => lg.get(k) ?? null;
  return {
    activeLimit: pro ? n('roster.active_limit') : null,
    activeLimitShortLine: pro ? n('roster.active_limit_short_line') : null,
    activeMinLinemen: pro ? n('roster.active_min_linemen') : null,
    elevationsMaxPerGame: pro ? n('roster.elevations_max_per_game') ?? 0 : 0,
    reportDeadlineMin: pro ? n('roster.inactives_due_minutes_before_kickoff') : null,
    emergencyQbActiveQbs: pro ? n('roster.emergency_qb_active_qbs') ?? 0 : 0,
    emergencyQbFromPracticeSquad: pro && n('roster.emergency_qb_from_practice_squad') === 1,
    radioAllowed: rs.bool('comm.c2p_allowed'),
    radioOnFieldOffense: rs.num('comm.c2p_receivers_offense'),
    radioOnFieldDefense: rs.num('comm.c2p_receivers_defense'),
    radioDesignatedOffense: rs.num('comm.c2p_designated_offense'),
    radioDesignatedDefense: rs.num('comm.c2p_designated_defense'),
    captainsMax: rs.num('toss.captains_max'),
    deferAllowed: rs.bool('toss.defer_allowed'),
    tossMinutesBefore: rs.num('toss.minutes_before_kickoff'),
    fieldPresenceMin: rs.num('toss.field_presence_minutes'),
    lateFieldPenaltyYd: rs.num('toss.late_field_penalty_yd'),
    challengeDesigneeAllowed: pro,
    halftimeMin: rs.num('clock.halftime_min'),
    endZoneDepthFt: rs.num('field.end_zone_depth_ft'),
    officiatingReviewMaxPlays: pro ? UNKEYED.officiatingReviewMaxPlays : 0,
  };
}

/** What the frame reads from the live game (the GameCallingSession satisfies it). */
export interface FrameGame {
  readonly events: readonly { readonly type: string; readonly record?: PlayRecord }[];
  readonly final: boolean;
  readonly userSide: Side;
  readonly geometry: GameDeps['geometry'];
  readonly params: GameDeps['params'];
  situation(): { readonly period: number; readonly score: readonly [number, number] };
}

export type FramePhase = 'pregame' | 'live' | 'halftime' | 'postgame' | 'done';

/** One team's box line (P3.1.1 query over the credits). */
export interface BoxLine { side: Side; points: number; totals: Record<string, number> }
export interface BoxPlayer { side: Side; playerId: number; name: string; line: string }

export const BOX_STATS = ['pass_completions', 'pass_attempts', 'pass_yards', 'pass_touchdowns', 'pass_interceptions', 'rush_carries', 'rush_yards', 'rush_touchdowns', 'sacks_taken', 'fumble_lost', 'penalties', 'penalty_yards'] as const;
export const ADJUSTMENT_KINDS: readonly gameday.AdjustmentKind[] = ['technique', 'protection', 'matchup', 'coverage', 'sheet_mark', 'alert', 'new_call'];
export const POSTGAME_TONES: readonly gameday.PostgameTone[] = ['proud', 'level', 'demanding', 'angry', 'brief'];
export const ANSWER_STYLES: readonly gameday.AnswerStyle[] = ['accountable', 'protect_player', 'deflect', 'praise', 'criticise_player', 'criticise_officials', 'criticise_self', 'decline'];

export interface FrameChoices {
  /** Pregame talk themes offered while the talk task is open (I1.6.1). */
  talkThemes: readonly string[];
  adjustmentKinds: readonly string[];
  tones: readonly string[];
  answerStyles: readonly string[];
  dayAfter: readonly string[];
  /** Players the staff put forward for game balls (top credited lines of the user's side). */
  ballCandidates: readonly { id: string; name: string; reason: string }[];
  /** The open media question, if any. */
  question: { n: number; topic: string } | null;
  /** Installed plan calls of the attending unit not yet on its sheet, which a halftime new call can add (I8.2.2). */
  newCalls: readonly { id: string; label: string }[];
}

/** The live sheet as the halftime menu reaches it: plan calls off the sheet, and putting one on (I8.1.2, G7). */
export interface FrameCalls {
  options(unit: Unit): { id: string; label: string }[];
  add(unit: Unit, id: string): boolean;
}

export interface FrameView {
  phase: FramePhase;
  /** Reason the last command was refused, null when it applied. */
  refused: string | null;
  /** The game plan and call sheet are locked from kickoff (I1.1.1 sheet_edits locks at its deadline). */
  planLocked: boolean;
  pregame: PregameViewData | null;
  halftime: HalftimeViewData | null;
  postgame: (PostgameViewData & { box: BoxLine[]; players: BoxPlayer[]; won: boolean; tied: boolean }) | null;
  choices: FrameChoices;
}

export interface GameFrameOptions {
  readonly gameId: string;
  readonly ruleSetId: string;
  /** Seeded draws for the frame (handshake notice, media questions): an engine-core stream's uniform(). */
  readonly draw: () => number;
  readonly playerName?: (id: number) => string;
  /** The rung owns the game-day tasks (head coach); below head coach the boss owns them (S4). */
  readonly ownsTasks?: boolean;
  /** Rival or elimination game (C3). */
  readonly stakes?: gameday.Stakes;
  /**
   * What the room brings to this game's talks and day after (play/game-day `frameContextOf`): the inputs the locker
   * room scores the talks with after the game, so the screens show the same fit the record keeps. Absent (tests, a
   * world without the user's room): the neutral values.
   */
  readonly context?: FrameTalkContext;
  /** The live call sheet; absent where no sheet exists (a staff-only console), and then no new call can be added. */
  readonly calls?: FrameCalls;
}

/** The room's inputs to the frame's talks and day after (I1.6.1, I10.2.1, I10.5.2). */
export interface FrameTalkContext {
  /** I10.2.1 result against expectation: the two teams' records going in (no point spread is kept). */
  readonly expectation: gameday.GameSummary['expectation'];
  /** I1.6.1 share of the room under 25. */
  readonly youngShare: number;
  /** L2 the head coach's credibility with the room, 0 to 1. */
  readonly credibility: number;
  /** Repeats: the last pregame theme and postgame tone given and how many games running. */
  readonly lastTheme: string | null;
  readonly themeStreak: number;
  readonly lastTone: string | null;
  readonly toneStreak: number;
  /** I10.5.2 rule 4: Victory Mondays granted in the last four weeks. */
  readonly offsInLastFourWeeks: number;
}

const NEUTRAL_CONTEXT: FrameTalkContext = { expectation: 'even', youngShare: 0, credibility: 0.5, lastTheme: null, themeStreak: 0, lastTone: null, toneStreak: 0, offsInLastFourWeeks: 0 };

/** The frame state of one game. Commands are applied in order, so a save replays them (Q1.3.1). */
export class GameFrame {
  readonly rules: gameday.GameDayRules;
  readonly log: GameFrameCommand[] = [];
  pregame: gameday.PregameState;
  halftime: gameday.HalftimeSession | null = null;
  halftimeDone = false;
  postgame: gameday.PostgameRecord;
  pregameTalk: gameday.PregameTalkEffect | null = null;
  postgameEffect: { talk: gameday.PostgameTalkEffect | null; dayAfter: gameday.DayAfterEffect | null; media: gameday.MediaSession | null } = { talk: null, dayAfter: null, media: null };
  questions: gameday.Question[] | null = null;
  private answers: gameday.Answer[] = [];
  private refusal: string | null = null;
  private game: FrameGame | null = null;
  private closed = false;
  private newCalls = 0;

  private get ctx(): FrameTalkContext { return this.o.context ?? NEUTRAL_CONTEXT; }

  constructor(private readonly o: GameFrameOptions) {
    this.rules = gameDayRulesOf(o.ruleSetId);
    let s = gameday.startPregame({ rules: this.rules, emergencyQbPossible: this.rules.emergencyQbActiveQbs > 0 });
    if (o.ownsTasks === false) s = { ...s, tasks: Object.fromEntries(Object.entries(s.tasks).map(([k, t]) => [k, { ...t, owner: 'boss' }])) };
    this.pregame = s;
    this.postgame = gameday.emptyPostgame(o.gameId);
  }

  /** Joins the live game; the frame reads its period, score and plays from here on. */
  attach(game: FrameGame): void { this.game = game; }

  get kickedOff(): boolean { return this.pregame.now <= 0; }

  phase(): FramePhase {
    if (!this.kickedOff) return 'pregame';
    const g = this.game;
    if (g?.final) return this.closed ? 'done' : 'postgame';
    if (this.halftime && !this.halftimeDone) return 'halftime';
    if (g && !this.halftimeDone && g.situation().period >= 3) return 'halftime';
    return 'live';
  }

  /** Whether the live clock may run (kickoff reached, not stopped for halftime). */
  clockRuns(): boolean { const p = this.phase(); return p === 'live'; }

  private refuse(reason: string): false { this.refusal = reason; return false; }

  /** Applies one frame command; false with `view().refused` set when the core refused it. */
  send(c: GameFrameCommand): boolean {
    this.refusal = null;
    const ok = this.apply(c);
    if (ok) this.log.push(c);
    return ok;
  }

  private apply(c: GameFrameCommand): boolean {
    switch (c.type) {
      case 'pregame.do_task': case 'pregame.delegate': {
        if (this.kickedOff) return this.refuse('kicked_off');
        const id = c.task as gameday.TaskId;
        const r = c.type === 'pregame.do_task' ? gameday.doTask(this.pregame, id, c.costMin) : gameday.delegate(this.pregame, id, c.staffId);
        if (!r.ok) return this.refuse(r.reason);
        this.pregame = r.state;
        if (id === 'talk' && c.type === 'pregame.do_task') { const theme = (c.theme as gameday.PregameTheme | undefined) ?? 'calm_detailed'; this.pregameTalk = gameday.pregameTalk({ theme, stakes: this.o.stakes ?? 'normal', youngShare: this.ctx.youngShare, sameThemeStreak: theme === this.ctx.lastTheme ? this.ctx.themeStreak : 0, keys: [] }); }
        return true;
      }
      case 'pregame.advance': if (this.kickedOff) return this.refuse('kicked_off'); this.pregame = gameday.advanceToNextDeadline(this.pregame); return true;
      case 'pregame.run_to_kickoff': if (this.kickedOff) return this.refuse('kicked_off'); this.pregame = gameday.runToKickoff(this.pregame); return true;
      case 'halftime.open': {
        if (this.phase() !== 'halftime') return this.refuse('not_halftime');
        const h = gameday.openHalftime(gameday.halftimeWorkingMinutes(this.rules.halftimeMin), c.attending, c.staffMin);
        if (typeof h === 'string') return this.refuse(h);
        this.halftime = h;
        return true;
      }
      case 'halftime.add': {
        if (this.phase() !== 'halftime') return this.refuse('not_halftime');
        if (!this.halftime) this.apply({ type: 'halftime.open', attending: 'offense' });
        const a = (c.item as { adjustment?: gameday.Adjustment }).adjustment;
        // A new call must be an installed plan call of the unit that is not on its sheet yet (I8.2.2: never a new design).
        if (a?.kind === 'new_call' && !this.o.calls?.options(a.unit).some((x) => x.id === a.target)) return this.refuse('call_not_in_plan');
        const h = gameday.addHalftimeItem(this.halftime!, c.item as unknown as gameday.HalftimeItem);
        if (typeof h === 'string') return this.refuse(h);
        if (a?.kind === 'new_call' && !this.o.calls!.add(a.unit, a.target)) return this.refuse('call_not_added');
        this.halftime = h;
        if (a?.kind === 'new_call') this.newCalls++;
        return true;
      }
      case 'halftime.openers': return this.phase() === 'halftime' ? this.apply({ type: 'halftime.add', item: { kind: 'openers', unit: c.unit } }) : this.refuse('not_halftime');
      case 'halftime.end': {
        if (this.phase() !== 'halftime') return this.refuse('not_halftime');
        if (!this.halftime) { const h = gameday.openHalftime(gameday.halftimeWorkingMinutes(this.rules.halftimeMin), 'offense'); if (typeof h !== 'string') this.halftime = h; }
        this.halftimeDone = true;
        return true;
      }
      default: return this.applyPost(c);
    }
  }

  private applyPost(c: GameFrameCommand): boolean {
    if (this.phase() !== 'postgame') return this.refuse('not_postgame');
    const won = this.result().won;
    switch (c.type) {
      case 'postgame.handshake': {
        if (this.postgame.handshake) return this.refuse('already_done');
        const result = gameday.handshake({ own: c.manner, other: 'normal', tieExists: false, provoked: false }, this.o.draw);
        this.postgame = { ...this.postgame, handshake: { own: c.manner, other: 'normal', result } };
        return true;
      }
      case 'postgame.talk': {
        if (this.postgame.talk) return this.refuse('already_done');
        const effect = gameday.postgameTalk({ tone: c.tone, points: c.points, game: this.summary(), credibility: this.ctx.credibility, sameToneStreak: c.tone === this.ctx.lastTone ? this.ctx.toneStreak : 0, callouts: [] });
        this.postgame = { ...this.postgame, talk: { tone: c.tone, points: [...c.points], effect, captainSpoke: false } };
        this.postgameEffect.talk = effect;
        return true;
      }
      case 'postgame.game_balls': {
        if (this.postgame.gameBalls.length) return this.refuse('already_done');
        const cands = new Map(this.ballCandidates().map((b) => [b.id, b]));
        const r = gameday.giveGameBalls(won, c.receivers.map((id) => ({ id, kind: 'player' as const, reason: cands.get(id)?.reason ?? '' })));
        if (typeof r === 'string') return this.refuse(r);
        this.postgame = { ...this.postgame, gameBalls: r };
        return true;
      }
      case 'postgame.answer': case 'postgame.skip_media': {
        if (this.postgame.media) return this.refuse('already_done');
        if (c.type === 'postgame.skip_media') return this.closeMedia('skip');
        const q = this.mediaQuestions().find((x) => x.n === c.question);
        if (!q || this.answers.some((a) => a.question === q.n)) return this.refuse('no_question');
        this.answers.push({ question: q.n, style: c.style as gameday.AnswerStyle });
        if (this.answers.length >= this.mediaQuestions().length) this.closeMedia(this.answers);
        return true;
      }
      case 'postgame.notes': {
        this.postgame = { ...this.postgame, notes: gameday.firstNotes(c.text, c.mustSee, {}, []) };
        return true;
      }
      case 'postgame.day_after': {
        if (this.postgame.dayAfter) return this.refuse('already_done');
        this.postgameEffect.dayAfter = gameday.dayAfter({ choice: c.choice, won, sloppy: this.summary().sloppy, offsInLastFourWeeks: this.ctx.offsInLastFourWeeks, arrivalHourAfterMidnight: null });
        this.postgame = { ...this.postgame, dayAfter: c.choice };
        return true;
      }
      case 'postgame.send_play': {
        const r = gameday.submitPlays(this.postgame.office.map((o) => ({ playId: o.playId, question: '' })), [{ playId: c.playId, question: c.question }], this.rules.officiatingReviewMaxPlays);
        if (!r.accepted.length) return this.refuse('office_limit');
        this.postgame = { ...this.postgame, office: [...this.postgame.office, { playId: c.playId, reply: 'no_comment' }] };
        return true;
      }
      default: return this.refuse('unknown_command');
    }
  }

  private closeMedia(answers: gameday.Answer[] | 'skip'): true {
    const m = gameday.runMediaSession(this.mediaQuestions(), answers);
    this.postgame = { ...this.postgame, media: m };
    this.postgameEffect.media = m;
    return true;
  }

  /** Marks the postgame finished (the user leaves for the office). */
  close(): void { this.closed = true; }

  private records(): PlayRecord[] {
    const out: PlayRecord[] = [];
    for (const e of this.game?.events ?? []) if (e.type === 'play_resolved' && e.record) out.push(e.record);
    return out;
  }

  result(): { won: boolean; tied: boolean; margin: number } {
    const g = this.game;
    if (!g) return { won: false, tied: true, margin: 0 };
    const sc = g.situation().score, me = g.userSide, them = me === 0 ? 1 : 0;
    return { won: sc[me] > sc[them], tied: sc[me] === sc[them], margin: Math.abs(sc[me] - sc[them]) };
  }

  /** The game as the players saw it (N2 summary): turnovers and penalties make it sloppy. */
  summary(): gameday.GameSummary {
    const r = this.result();
    const box = this.box();
    const mine = box.lines[this.game?.userSide ?? 0]?.totals ?? {};
    const turnovers = (mine['pass_interceptions'] ?? 0) + (mine['fumble_lost'] ?? 0);
    const sloppy = turnovers >= 3 || (mine['penalties'] ?? 0) >= 10;
    const supports = [turnovers >= 2 ? 'turnovers' : null, (mine['penalties'] ?? 0) >= 8 ? 'penalties' : null, 'effort'].filter((x): x is string => x !== null);
    return { won: r.won, margin: r.margin, expectation: this.ctx.expectation, sloppy, lowEffort: false, supports };
  }

  /** Box score from the credits of every play (P3.1.1). */
  box(): { lines: BoxLine[]; players: BoxPlayer[] } {
    const g = this.game;
    if (!g) return { lines: [], players: [] };
    const deps = { geometry: g.geometry, params: g.params };
    const rows = this.records().flatMap((r) => stats.credits(r, deps));
    const b = stats.boxScore(rows);
    const sc = g.situation().score;
    const pick = (t: Readonly<Record<string, number>>) => Object.fromEntries(BOX_STATS.map((k) => [k, t[k] ?? 0]));
    const lines = ([0, 1] as const).map((side) => ({ side, points: sc[side], totals: pick(b.teams[side].totals) }));
    const name = this.o.playerName ?? ((id: number) => `#${id}`);
    const players = b.players.filter((p) => p.playerId !== null).map((p) => {
      const t = p.totals;
      const parts: string[] = [];
      if (t['pass_attempts']) parts.push(`${t['pass_completions'] ?? 0}/${t['pass_attempts']} ${t['pass_yards'] ?? 0} pass yds`);
      if (t['rush_carries']) parts.push(`${t['rush_carries']} for ${t['rush_yards'] ?? 0} rush`);
      if (t['receptions']) parts.push(`${t['receptions']} rec ${t['receiving_yards'] ?? 0}`);
      if (t['sacks']) parts.push(`${t['sacks']} sacks`);
      if (t['interceptions']) parts.push(`${t['interceptions']} int`);
      return { side: p.side, playerId: p.playerId!, name: name(p.playerId!), line: parts.join(', '), weight: (t['pass_yards'] ?? 0) / 2 + (t['rush_yards'] ?? 0) + (t['receiving_yards'] ?? 0) + 25 * ((t['sacks'] ?? 0) + (t['interceptions'] ?? 0)) };
    }).filter((p) => p.line !== '');
    players.sort((a, b2) => a.side - b2.side || b2.weight - a.weight);
    return { lines, players: players.map(({ weight: _w, ...p }) => p) };
  }

  /** The staff's game ball suggestions: the three best credited lines of the user's side. */
  ballCandidates(): { id: string; name: string; reason: string }[] {
    const me = this.game?.userSide ?? 0;
    return this.box().players.filter((p) => p.side === me).slice(0, 3).map((p) => ({ id: String(p.playerId), name: p.name, reason: p.line }));
  }

  /** The user's player with the most giveaways (interceptions thrown plus fumbles lost), two or more; ties go to the lower id. */
  mostGiveaways(): string | null {
    const g = this.game;
    if (!g) return null;
    const deps = { geometry: g.geometry, params: g.params };
    const b = stats.boxScore(this.records().flatMap((r) => stats.credits(r, deps)));
    let best: { id: number; n: number } | null = null;
    for (const p of b.players) {
      if (p.playerId === null || p.side !== g.userSide) continue;
      const t = p.totals;
      const n = (t['pass_interceptions'] ?? 0) + (t['sack_fumbles_lost'] ?? 0) + (t['receiving_fumbles_lost'] ?? 0) + (t['rush_fumbles_lost'] ?? 0);
      if (n >= 2 && (!best || n > best.n || (n === best.n && p.playerId < best.id))) best = { id: p.playerId, n };
    }
    return best ? String(best.id) : null;
  }

  /** The news conference questions, drawn once from the game's events (I10.4.1). */
  mediaQuestions(): gameday.Question[] {
    if (this.questions) return this.questions;
    const recs = this.records();
    const events: gameday.GameEvent[] = [];
    const turn = recs.filter((r) => (r as unknown as { turnover?: unknown }).turnover).length;
    // The question names the user's player who gave the ball away most (two or more), so an answer about him reaches
    // that person (I10.4.1 "protect the player", "criticise a player"); otherwise it is about the team.
    const giver = turn ? this.mostGiveaways() : null;
    if (turn) events.push({ id: 'turnovers', topic: 'decision', unusual: 0.5, cost: Math.min(1, turn / 4), ...(giver !== null ? { playerId: giver } : {}) });
    events.push({ id: 'result', topic: 'direction', unusual: 0.3, cost: this.result().won ? 0.2 : 0.7 });
    events.push({ id: 'opponent', topic: 'opponent', unusual: 0.2, cost: 0.3 });
    if (this.postgame.handshake?.result.mediaNotice) events.push({ id: 'handshake', topic: 'handshake', unusual: 0.8, cost: 0.5 });
    this.questions = gameday.drawQuestions(events, !this.result().won && !this.result().tied, this.o.draw);
    return this.questions;
  }

  view(): FrameView {
    const phase = this.phase();
    const post = phase === 'postgame' || phase === 'done';
    const box = post ? this.box() : null;
    const r = this.result();
    const asked = post && !this.postgame.media ? this.mediaQuestions().find((q) => !this.answers.some((a) => a.question === q.n)) ?? null : null;
    return {
      phase, refused: this.refusal, planLocked: this.kickedOff,
      pregame: pregameView(this.pregame),
      halftime: this.halftime ? halftimeView(this.halftime) : null,
      postgame: post ? { ...postgameView(this.postgame), box: box!.lines, players: box!.players, won: r.won, tied: r.tied } : null,
      choices: {
        talkThemes: [...gameday.PREGAME_THEMES],
        adjustmentKinds: ADJUSTMENT_KINDS,
        tones: post ? gameday.allowedTones(false, false) : POSTGAME_TONES,
        answerStyles: ANSWER_STYLES,
        dayAfter: post ? gameday.dayAfterOptions('normal', r.won) : [],
        ballCandidates: post ? this.ballCandidates() : [],
        question: asked ? { n: asked.n, topic: asked.topic } : null,
        newCalls: phase === 'halftime' && this.o.calls ? this.o.calls.options(this.halftime?.attending ?? 'offense') : [],
      },
    };
  }

  /** New calls added at halftime (they go onto the live sheet through the host). */
  get halftimeNewCalls(): number { return this.newCalls; }

  /**
   * What the game day leaves in the career (I10.6 game record): the command log, so a replay over the same game
   * gives the same record (Q1.3.1), the choices made, and the team-level effects they carry into the week.
   */
  record(): FrameRecord {
    const r = this.result();
    const talk = this.postgameEffect.talk, day = this.postgameEffect.dayAfter, media = this.postgameEffect.media;
    return {
      gameId: this.o.gameId, won: r.won, tied: r.tied, margin: r.margin,
      log: this.log.map((c) => JSON.parse(JSON.stringify(c)) as GameFrameCommand),
      pregameTalk: this.pregameTalk,
      halftime: this.halftime ? { attending: this.halftime.attending, items: this.halftime.items.map((i) => i.kind === 'adjustment' ? `${i.adjustment.kind}:${i.adjustment.target}` : i.kind), newCalls: this.newCalls } : null,
      postgame: this.postgame,
      effects: {
        moraleZ: (talk?.moraleZ ?? 0) + (day?.moraleZ ?? 0),
        credibilityDelta: (talk?.credibilityDelta ?? 0) + (day?.credibilityDelta ?? 0),
        recoveryDays: day?.recoveryDays ?? 0,
        correctionsEfficiency: day?.correctionsEfficiency ?? 1,
        media: media?.effects ?? [],
        acts: media?.acts ?? [],
        recognitions: this.postgame.gameBalls,
        dayAfter: day,
      },
      summary: this.summary(),
    };
  }
}

/** The career's copy of one game day (play/game-day.ts stores it in the world). */
export interface FrameRecord {
  readonly gameId: string;
  readonly won: boolean;
  readonly tied: boolean;
  readonly margin: number;
  readonly log: readonly GameFrameCommand[];
  readonly pregameTalk: gameday.PregameTalkEffect | null;
  readonly halftime: { readonly attending: string; readonly items: readonly string[]; readonly newCalls: number } | null;
  readonly postgame: gameday.PostgameRecord;
  readonly effects: {
    /** Team morale change in z from the postgame talk and the day after (I10.2.1, I10.6.1). */
    readonly moraleZ: number;
    /** Head coach credibility change with the room (L2) from the talk and the day after. */
    readonly credibilityDelta: number;
    readonly recoveryDays: number;
    readonly correctionsEfficiency: number;
    readonly media: readonly gameday.MediaEffect[];
    readonly acts: readonly gameday.BreakableAct[];
    readonly recognitions: readonly gameday.RecognitionEvent[];
    /** The day-after choice's own effect (I10.5.2), kept apart so the room takes it once. Absent in older saves. */
    readonly dayAfter?: gameday.DayAfterEffect | null;
  };
  /** The game as the players saw it (N2 summary): the room scores the postgame talk against it. Absent in older saves. */
  readonly summary?: gameday.GameSummary;
}

/** The live session as the frame factory reads it (GameCallingSession satisfies it). */
export interface FrameSession extends FrameGame {
  readonly rules: { readonly id: string };
  readonly gameId: number;
  readonly streams: GameDeps['streams'];
  /** The console's driver (GameCallingSession): its sheets take the halftime new calls. */
  readonly driver?: { readonly state: ConsoleState };
  addCall?(unit: Unit, entry: SheetEntry): boolean;
}

/**
 * The live sheet of a session: plan-pool calls of a unit that are installed and not on any of its boxes, put on the
 * sheet's in-game box with ids `in_game/h<n>` so a replayed log gives the same sheet (Q1.3.1).
 */
export function sessionCalls(session: FrameSession): FrameCalls | undefined {
  const d = session.driver, add = session.addCall?.bind(session);
  if (!d || !add) return undefined;
  const offSheet = (unit: Unit) => reachableCalls(d.state, unit).filter((x) => x.boxId === null && x.entry.readiness !== 'not_installed');
  return {
    options: (unit) => offSheet(unit).map((x) => ({ id: x.entry.id, label: x.entry.label })),
    add: (unit, id) => {
      const hit = offSheet(unit).find((x) => x.entry.id === id);
      if (!hit) return false;
      const n = (d.state.cfg.sheets[unit]?.boxes.find((b) => b.id === IN_GAME_BOX)?.entries.length ?? 0) + 1;
      const r = drawCall(hit.entry, { id: `${IN_GAME_BOX}/h${n}` });
      return r.ok && add(unit, r.entry);
    },
  };
}

/**
 * The frame of one live game: rules from the session's rule set, draws from the game's own seed under the
 * stream named coachAI under the scope ['game_frame', game id] (J13.4.1), and attached to the session.
 */
export function frameForSession(session: FrameSession, o: Pick<GameFrameOptions, 'playerName' | 'ownsTasks' | 'stakes' | 'context'> = {}): GameFrame {
  const gameId = String(session.gameId);
  const s = session.streams('coachAI', ['game_frame', gameId]); // its own scope: no other draw sequence moves
  const calls = sessionCalls(session);
  const f = new GameFrame({ gameId, ruleSetId: session.rules.id, draw: () => s.uniform(), ...o, ...(calls ? { calls } : {}) });
  f.attach(session);
  return f;
}
