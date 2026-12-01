// The seat's football desk in a played season (plan item 2b): the team's playbook (G3), the week's game plan
// and call sheets (G6, G7), the install board (G5) and the console setup the sheets feed (G-60). It keeps the
// state the G-67 and G-68 commands return and builds the read-model inputs the football screens read, so
// the screens show the season's own team and an edit on the call sheet is the sheet the console calls from.
//
// What the season does not carry yet is passed as "none", never made up:
// - Readiness and practice: no knowledge book or practice plan runs in the season yet (practice desk, PR 285),
//   so the staff have no readiness estimate (null), nothing is practised, and the week has no team reps.
// - Scouting: no opponent board yet (G-66 in the week loop), so the plan's looks column is empty.
// - Head coach card: no K3 chart is built for the seat yet, so there is no card (null).
// - Players on the install board: the season's rosters are placeholder depth slots, not people (G-17).
import { defenseDesigner as dd, gameplan as gp, playbook as pb } from '@gm/football-content';
import { knowledge, week as leagueWeek } from '@gm/league';
import { resolveRuleSet } from '@gm/rules-data';
import type { designer } from '@gm/football-lang';
import type { RuleSet } from '@gm/schema';
import { runGameplanCommand, type GameplanCommand, type GameplanState } from '../commands/gameplan/index.ts';
import { runInstallCommand, type InstallCommand, type InstallState } from '../commands/install/index.ts';
import { runPlaybookCommand, type PlaybookCommand, type PlaybookState } from '../commands/playbook/index.ts';
import type { ConsoleConfig } from '../commands/game-calling/index.ts';
import { contentBook, type ContentBook } from '../coach-calling/content.ts';
import { buildGameplanView, sheetReview, type GameplanInput, type GameplanUnit } from '../read-models/gameplan/model.ts';
import type { GameplanView } from '../read-models/gameplan/types.ts';
import { buildInstallView, type InstallInput, type InstallUnitInput } from '../read-models/install/model.ts';
import type { InstallView } from '../read-models/install/types.ts';
import { buildPlaybookView, type PlaybookInput } from '../read-models/playbook/model.ts';
import type { PlaybookFilter, PlaybookView } from '../read-models/playbook/types.ts';
import { defenseDesignerView, type DefenseDesignerCore, type DefenseDesignerView, type RunFamilyId } from '../read-models/defense-designer/index.ts';
import { consoleConfigFor, staffDraft, toConsoleSheet, type DraftUnit } from '../sheet-bridge/index.ts';
import type { SheetEntry } from '../commands/game-calling/sheet.ts';
import { designedPlayDef, type DesignedPlayDef } from './designed-play.ts';
import { designedDefenseDef, type DesignedDefenseDef } from './designed-defense.ts';
import { DESK_SAVE_VERSION, decodeDeskValue, encodeDeskValue } from './desk-save.ts';

export type DeskSide = pb.Book;
export type InstallMode = InstallView['mode'];

export interface FootballDeskOptions {
  readonly teamId: number;
  readonly ruleSetId: string;
  readonly level: 'pro' | 'college';
  /** The user's job (G3.4.3 access table). Default: head coach, the seat the career root plays. */
  readonly holder?: pb.Holder;
  /**
   * K2.1.4 preparation of the coordinator who drafts each side, as a z value. ASSUMPTION until the staff people
   * are in the season: an average coordinator (z 0), the same value the console's staff setup uses.
   */
  readonly staffPreparationZ?: number;
}

/** What a command did, for the screen's message line: the notes on success, the refusal and its rule otherwise. */
export type DeskResult = { readonly ok: true; readonly notes: readonly string[]; readonly file?: string } | { readonly ok: false; readonly refusal: string; readonly rule?: string };

const DRAFT_UNITS: readonly DraftUnit[] = ['offense', 'defense'];
/** Book section of a designed play by its kind (G3.1.1 OFFENSE_SECTIONS). */
const DESIGN_SECTION: Readonly<Record<string, string>> = {
  run: 'run', draw: 'run', qb_run: 'run', dropback_pass: 'dropback', quick_pass: 'quick', play_action: 'play_action',
  movement_pass: 'movement', screen: 'screen', rpo: 'rpo', trick: 'trick', kneel: 'two_minute', spike: 'two_minute',
};
const USER_ID = 'user';
/** Sheet game id while the seat's next game is not known yet (a bye week ahead of it). */
const NEXT_GAME = 'next';
/** PLACEHOLDER until the depth chart feeds the special-teams unit: fakes and two-point plays use 11 personnel (as the staff console setup). */
const PLACEHOLDER_SPECIAL_PERSONNEL = '11';

/** The content book cut to the plays of the team's playbook, so the staff draft only calls plays the book holds. */
export function bookContent(book: pb.Playbook, all: ContentBook = contentBook()): ContentBook {
  const has = (id: string) => book.plays.has(id) && book.plays.get(id)!.status !== 'retired';
  return {
    plays: new Map([...all.plays].filter(([id]) => has(id))),
    defense: new Map([...all.defense].filter(([id]) => has(id))),
  };
}

/** Full practice days of a normal week from the level's shipped week template (H1.1.1). */
export function normalPracticeDays(rules: RuleSet): number {
  const has = new Set(rules.keys());
  const set = leagueWeek.defaultSet((k) => { if (!has.has(k)) return undefined; try { return rules.num(k); } catch { return undefined; } });
  const prep = leagueWeek.prepDays(null, 0);
  const kinds = leagueWeek.kindSequence(set, prep, leagueWeek.weekShape(prep, false, false));
  const practice = new Set(Object.entries(set.kinds).filter(([, blocks]) => blocks.some((b) => b.type === 'practice')).map(([k]) => k));
  return kinds.filter((k) => practice.has(k)).length;
}

/**
 * Install units of a side from the book (G5.1.1 over G1.7.1). A part is a unit; a play is a unit that needs
 * its parts. Offense learning units per group follow the G1.7.1 starting values: a formation 1 for each
 * group that aligns (receivers, tight ends, backs), a protection 3 for the line, back and quarterback, a run
 * scheme 3 for the line and 1 for the back, a concept 2 for the quarterback, a tag 1 for the receivers, and
 * a play made of known parts still 1 for the quarterback. Defense (G2 gives no per-group split): ASSUMPTION,
 * a front for the line and linebackers, a coverage for the linebackers and secondary, a pressure for all
 * three, 1 unit each.
 */
export function installUnits(book: pb.Playbook, words: pb.WordList, side: DeskSide): InstallUnitInput[] {
  const OFFENSE: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    formation: { WR: 1, TE: 1, RB: 1 }, protection: { OL: 1, RB: 1, QB: 1 }, run: { OL: 3, RB: 1 }, concept: { QB: 2 }, tag: { WR: 1 },
  };
  const DEFENSE: Readonly<Record<string, Readonly<Record<string, number>>>> = {
    front: { DL: 1, LB: 1 }, coverage: { LB: 1, DB: 1 }, pressure: { DL: 1, LB: 1, DB: 1 },
  };
  const table = side === 'offense' ? OFFENSE : side === 'defense' ? DEFENSE : {};
  const word = (id: string) => words.entries.get(id)?.word ?? book.parts.get(id)?.words.descriptive ?? id;
  const items = (partId: string, perGroup: Readonly<Record<string, number>>): Record<string, string[]> =>
    Object.fromEntries(Object.entries(perGroup).map(([g, n]) => [g, Array.from({ length: n }, (_, i) => `${partId}#${g}${i + 1}`)]));
  const parts = new Map<string, InstallUnitInput>();
  const plays: InstallUnitInput[] = [];
  for (const play of book.plays.values()) {
    if (play.book !== side || play.status === 'retired') continue;
    const needs: string[] = [];
    const partIds = [...Object.values(play.parts), ...play.tags];
    for (const id of partIds) {
      const part = book.parts.get(id);
      if (!part) continue;
      const per = table[part.type];
      if (!per) continue;
      needs.push(id);
      if (!parts.has(id)) parts.set(id, { id, label: word(id), kind: 'part', items: items(id, per), requires: [] });
    }
    const call = pb.renderCall(book, words, pb.familyTemplate(side, 'descriptive'), { playId: play.id, tags: [] }).text;
    plays.push({ id: play.id, label: call, kind: 'play', items: side === 'offense' ? { QB: [`${play.id}#QB1`] } : {}, requires: needs });
  }
  return [...parts.values(), ...plays];
}

interface Week {
  readonly gameId: string | null;
  readonly plans: Record<DraftUnit, GameplanState>;
}

/** The desk in a career save (plain JSON; see desk-save.ts). The team and rule set come from the season, not the save. */
export interface FootballDeskSave {
  readonly v: number;
  readonly teamId: number;
  readonly state: unknown;
}

export class FootballDesk {
  readonly options: FootballDeskOptions;
  readonly rules: RuleSet;
  readonly holder: pb.Holder;
  private readonly killPartId: string | null;
  private book: PlaybookState;
  private week: Week;
  private readonly install: Record<DeskSide, InstallState> = {
    offense: { placed: {}, alwaysUp: [], listed: [] },
    defense: { placed: {}, alwaysUp: [], listed: [] },
    special_teams: { placed: {}, alwaysUp: [], listed: [] },
  };
  private stamp = 0;
  /** Last game's sheets as exported text, per unit. */
  private readonly lastWeek: Partial<Record<DraftUnit, string>> = {};
  private seq = 0;
  /** Plays published in the play designer, in the content's form, by playbook id (`design:<draft id>`). */
  private readonly designed = new Map<string, DesignedPlayDef>();
  /** Defenders redrawn by hand in the defensive call designer, by call id then slot id (O3.2.1 drawing), with the undo list. */
  private ddEdits = new Map<string, Record<string, DefenderEdit>>();
  /** Defensive calls published from the designer, in the content's form, by playbook id (`ddesign:<call id>`). */
  private readonly designedDefenses = new Map<string, DesignedDefenseDef>();
  /** Told of each defensive call published from the designer (the host puts one published mid-game on the console). */
  onDefensePublished: ((entryId: string, version: number) => void) | null = null;
  private ddUndo: { readonly callId: string; readonly slot: string; readonly before: DefenderEdit | undefined }[] = [];
  /** Bumps on every change, so a host can redraw. */
  version = 0;
  /** The last command's result, for the screen's message line. */
  last: DeskResult | null = null;

  constructor(o: FootballDeskOptions) {
    this.options = o;
    this.rules = resolveRuleSet(o.ruleSetId);
    this.holder = o.holder ?? { job: 'head_coach' };
    const { book, killPartId } = pb.starterBook(String(o.teamId));
    this.killPartId = killPartId;
    this.book = { book, words: pb.defaultWordList(book, 'descriptive'), links: [], history: pb.emptyHistory() };
    this.week = this.freshWeek(null);
  }

  /** Everything the coach has changed on the desk, for the career save. */
  save(): FootballDeskSave {
    return {
      v: DESK_SAVE_VERSION, teamId: this.options.teamId,
      state: encodeDeskValue({
        book: this.book, week: this.week, install: this.install, stamp: this.stamp, lastWeek: this.lastWeek, seq: this.seq, designed: this.designed,
        ddEdits: this.ddEdits, designedDefenses: this.designedDefenses,
      }),
    };
  }

  /** Puts a saved desk back (a loaded career). Refuses a save of another version or another team's desk. */
  restore(save: FootballDeskSave): void {
    if (save.v !== DESK_SAVE_VERSION) throw new Error(`football desk save version ${save.v} is not ${DESK_SAVE_VERSION}`);
    if (save.teamId !== this.options.teamId) throw new Error(`football desk save is for team ${save.teamId}, not ${this.options.teamId}`);
    const st = decodeDeskValue(save.state) as {
      book: PlaybookState; week: Week; install: Record<DeskSide, InstallState>; stamp: number; lastWeek: Partial<Record<DraftUnit, string>>;
      seq: number; designed: Map<string, DesignedPlayDef>; ddEdits?: Map<string, Record<string, DefenderEdit>>;
      designedDefenses?: Map<string, DesignedDefenseDef>;
    };
    this.book = st.book;
    this.week = st.week;
    for (const side of Object.keys(this.install) as DeskSide[]) if (st.install[side]) this.install[side] = st.install[side];
    this.stamp = st.stamp;
    for (const unit of DRAFT_UNITS) { if (st.lastWeek[unit] === undefined) delete this.lastWeek[unit]; else this.lastWeek[unit] = st.lastWeek[unit]; }
    this.seq = st.seq;
    this.designed.clear();
    for (const [k, d] of st.designed) this.designed.set(k, d);
    // Saves made before 2026-11-30 have no hand-drawn defenders.
    this.ddEdits = st.ddEdits instanceof Map ? new Map(st.ddEdits) : new Map();
    // Saves made before 2026-12-01 have no published defensive calls.
    this.designedDefenses.clear();
    if (st.designedDefenses instanceof Map) for (const [k, d] of st.designedDefenses) this.designedDefenses.set(k, d);
    this.ddUndo = [];
    this.version++;
  }

  /**
   * Works from this content book (library ids): below the head coach, his head coach's own book (the book gate,
   * world turnover/user-book.ts). The clock plays come with any book. Plays published in the designer stay. A book
   * that differs from the one held redrafts the week's sheets and clears the install board (a new system is
   * installed from the start); the same book changes nothing. Returns true when the book changed.
   */
  adoptBook(ids: readonly string[]): boolean {
    const next = pb.contentPlaybook(String(this.options.teamId), ids).book;
    const drawn = (id: string) => this.designed.has(id) || this.designedDefenses.has(id);
    const own = (b: pb.Playbook) => [...b.plays.values()].filter((e) => !drawn(e.id) && e.status !== 'retired').map((e) => e.id).sort().join(',');
    if (own(next) === own(this.book.book)) return false;
    let book = next;
    for (const e of this.book.book.plays.values()) if (drawn(e.id)) {
      const used = [...Object.values(e.parts), ...e.tags].filter((id): id is string => typeof id === 'string');
      const missing = used.flatMap((id) => { const part = this.book.book.parts.get(id); return part && !book.parts.has(id) ? [part] : []; });
      book = pb.withParts(book, missing);
      book = pb.addPlay(book, e);
    }
    this.book = { book, words: pb.defaultWordList(book, 'descriptive'), links: [], history: pb.emptyHistory() };
    for (const side of Object.keys(this.install) as DeskSide[]) this.install[side] = { placed: {}, alwaysUp: [], listed: [] };
    this.week = this.freshWeek(this.week.gameId);
    this.version++;
    return true;
  }

  get playbook(): pb.Playbook { return this.book.book; }
  get gameId(): string | null { return this.week.gameId; }

  template(side: DeskSide): pb.Template { return pb.familyTemplate(side, 'descriptive', side === 'offense' ? this.killPartId : null); }

  /** Coach-to-player radio cutoff in seconds from the rule set; null where the level has no radio. */
  cutoffS(): number | null {
    return this.rules.bool('comm.c2p_allowed') ? this.rules.num('comm.c2p_cutoff_seconds') : null;
  }

  /** The staff's draft of a side's sheet for a game, from the week's plan (Marlon's ruling 2026-11-26 07:06 UTC). */
  private draft(unit: DraftUnit, gameId: string, menu: readonly gp.MenuEntry[]): gp.Sheet {
    return staffDraft({
      unit, gameId, menu, preparationZ: this.options.staffPreparationZ ?? 0, level: this.options.level, book: bookContent(this.book.book, this.contentBook()),
    }).sheet;
  }

  private freshWeek(gameId: string | null): Week {
    const plan = (unit: DraftUnit): GameplanState => ({
      menu: [], approval: { state: 'draft' }, matchups: [], proposal: null,
      sheet: this.draft(unit, gameId ?? NEXT_GAME, []), card: null,
    });
    return { gameId, plans: { offense: plan('offense'), defense: plan('defense') } };
  }

  /**
   * Opens the game week for the seat's next game: a new game gets a new plan and the staff's sheets drafted
   * for it; the same game keeps every edit. Null means the coming step has no game for the seat (a bye, or
   * the season has not reached its first game): the staff draft for the next game they will play, and that
   * plan, edits included, becomes the game's when it is known.
   */
  prepare(gameId: string | null): void {
    if (gameId === this.week.gameId) return;
    if (this.week.gameId === null && gameId !== null) {
      const own = (st: GameplanState): GameplanState => ({ ...st, sheet: { ...st.sheet, gameId } });
      this.week = { gameId, plans: { offense: own(this.week.plans.offense), defense: own(this.week.plans.defense) } };
    } else {
      // The game just prepared for is last week's now: its sheets are kept as files to start the next from (G-68).
      if (this.week.gameId !== null) {
        for (const unit of DRAFT_UNITS) {
          const r = this.runGameplan(unit, { kind: 'export_sheet' });
          if (r.ok && r.file !== undefined) this.lastWeek[unit] = r.file;
        }
      }
      this.week = this.freshWeek(gameId);
    }
    this.version++;
  }

  /** True once a game's sheet for this unit is kept (a game has been prepared for before this one). */
  hasLastWeek(unit: GameplanUnit): boolean { return unit !== 'special_teams' && this.lastWeek[unit] !== undefined; }

  /** Starts this game's sheet from last game's: layout, entries, scripts, audibles and notes (start_from_sheet). */
  startFromLastWeek(unit: GameplanUnit): DeskResult {
    const text = unit === 'special_teams' ? undefined : this.lastWeek[unit];
    if (text === undefined) return this.changed({ ok: false, refusal: 'no sheet from last week is kept', rule: 'G7.1.1' });
    return this.runGameplan(unit, { kind: 'start_from_sheet', text });
  }

  private changed(r: DeskResult): DeskResult { this.last = r; this.version++; return r; }

  // ---------------------------------------------------------------- game plan and call sheet (G-68)

  private weekInstall(): gp.WeekInstall {
    const n = knowledge.knowledgeNumbers();
    // G5.2.1 daily limit times the normal week's full practice days (H1.1.1). Reps: no practice plan yet (PR 285).
    return { shortWeek: false, capacityUnits: knowledge.num(n, 'install.dailyLimit') * normalPracticeDays(this.rules), today: 0, repsFrom: () => 0, projectReadiness: () => 0 };
  }

  /** The read-model input for a unit's plan and sheet; special teams have no plan sheet (G7 menu groups), so null. */
  gameplanSource(unit: GameplanUnit): Omit<GameplanInput, 'teamId' | 'unit' | 'selectedSituation' | 'paper' | 'keyHints'> | null {
    if (unit === 'special_teams') return null;
    const s = this.week.plans[unit];
    return {
      holder: this.holder, book: this.book.book, words: this.book.words, template: this.template(unit), cutoffS: this.cutoffS(), rules: this.rules,
      menu: s.menu, board: { cells: [], stale: false, callerChanged: false }, week: this.weekInstall(), themes: [], sequences: [], culled: 0,
      approval: s.approval, matchups: s.matchups, proposal: s.proposal, repsAssigned: () => 0, repsAvailable: 0, qbDislikes: new Set<string>(),
      sheet: s.sheet, card: s.card, table: gp.leagueReference(this.options.level),
      readiness: () => null, timesCalled: () => 0, practiced: () => false, needsDoubtful: () => null, audibleReps: () => 0,
    };
  }

  gameplanView(unit: GameplanUnit, o: { readonly situation: string | null; readonly paper: gp.Paper; readonly keyHints: boolean }): GameplanView | null {
    const s = this.gameplanSource(unit);
    return s ? buildGameplanView({ ...s, teamId: this.options.teamId, unit, selectedSituation: o.situation, paper: o.paper, keyHints: o.keyHints }) : null;
  }

  runGameplan(unit: GameplanUnit, cmd: GameplanCommand): DeskResult {
    const src = this.gameplanSource(unit);
    if (!src || unit === 'special_teams') return this.changed({ ok: false, refusal: 'special teams calls come from the call menu, not a plan sheet', rule: 'G7' });
    const input: GameplanInput = { ...src, teamId: this.options.teamId, unit, selectedSituation: null, paper: 'letter', keyHints: true };
    const r = runGameplanCommand(this.week.plans[unit], {
      holder: this.holder, unit, at: ++this.stamp, userId: USER_ID, review: (sheet) => sheetReview({ ...input, sheet }),
    }, cmd);
    if (!r.ok) return this.changed({ ok: false, refusal: r.refusal, rule: r.rule });
    this.week.plans[unit] = r.state;
    return this.changed(r.file === undefined ? { ok: true, notes: r.notes } : { ok: true, notes: r.notes, file: r.file });
  }

  /** A new plan entry for a book play in a situation (O3.4.1 "add to plan"), with an id the replay repeats. */
  planEntry(unit: DraftUnit, playId: string, situationIds: readonly string[]): gp.MenuEntry {
    return { id: `plan.${unit}.${++this.seq}`, side: unit, call: { playId, tags: [] }, situationIds: [...situationIds], targetReps: 0 };
  }

  /** A new sheet entry for a book play (O3.4.2 "add to box"). */
  sheetEntry(playId: string): gp.Entry { return { id: `entry.${++this.seq}`, call: { playId, tags: [] } }; }

  /** The user's sheets for the console: what he sees on the call sheet screen is what he calls from (G-60). */
  sheets(): Readonly<Record<DraftUnit, gp.Sheet>> { return { offense: this.week.plans.offense.sheet, defense: this.week.plans.defense.sheet }; }

  /** The console setup for the seat's game from the desk's sheets (G-60 ConsoleConfig through the sheet bridge). */
  consoleConfig(gameId: string, bindings: readonly { readonly context: string; readonly keys: readonly string[] }[]): ConsoleConfig {
    this.prepare(gameId);
    return consoleConfigFor({
      rules: this.rules, gameId, bindings, sheets: this.sheets(), level: this.options.level,
      staffPreparationZ: { offense: this.options.staffPreparationZ ?? 0, defense: this.options.staffPreparationZ ?? 0 },
      special: { personnelOf: () => PLACEHOLDER_SPECIAL_PERSONNEL },
      inputs: { book: this.contentBook() },
    }).config;
  }

  // ---------------------------------------------------------------- playbook (G-67)

  /**
   * A play published in the play designer goes into the book (G3.1.1: the designer is where plays are made).
   * Its parts are the book's own where the draft names one (personnel by its code, formation by its part id);
   * a republished draft replaces its earlier version. Its content play (designed-play.ts) goes in the desk's
   * content book, so it can go on a call sheet, be called from the console and run in the tick engine.
   */
  addDesigned(play: designer.PlayDraft, version: number): pb.PlayEntry {
    const parts: Partial<Record<pb.CallSlot, string>> = {};
    const personnel = [...this.book.book.parts.values()].find((x) => x.type === 'personnel' && x.content === play.personnel);
    if (personnel) parts.personnel = personnel.id;
    if (play.formation.id && this.book.book.parts.has(play.formation.id)) parts.formation = play.formation.id;
    if (play.protection && this.book.book.parts.has(play.protection.id)) parts.protection = play.protection.id;
    const said = [play.name.formation, play.name.strength, play.name.motion, play.name.protection, play.name.concept, ...play.name.tags].filter((w) => w).join(' ');
    const entry: pb.PlayEntry = {
      id: `design:${play.id}`, book: 'offense', section: [DESIGN_SECTION[play.kind] ?? 'trick'],
      labels: [said || `Designed play ${play.id}`], status: 'valid', parts, tags: [], role: play.intent.role,
      // G1.7.1: a play is one learning unit on top of its parts.
      units: 1, beats: [...play.intent.beats], situations: [], origin: `design:${play.id}:v${version}`,
    };
    const had = this.book.book.plays.has(entry.id);
    this.book = { ...this.book, book: had ? pb.replacePlay(this.book.book, entry) : pb.addPlay(this.book.book, entry) };
    this.designed.set(entry.id, designedPlayDef(play, entry.id, version));
    this.version++;
    return entry;
  }

  /**
   * A designed play in the content's form by its playbook id, or by the versioned id a call carries
   * (`design:<draft id>@v<n>`): the latest published version. The tick engine's lookup for drawn plays.
   */
  designedPlay(id: string): DesignedPlayDef | undefined {
    const at = id.lastIndexOf('@v');
    return this.designed.get(at > 0 ? id.slice(0, at) : id);
  }

  /** The content set and the plays and defensive calls drawn in the designers: what the sheet bridge and the staff read. */
  contentBook(): ContentBook {
    const all = contentBook();
    if (this.designed.size === 0 && this.designedDefenses.size === 0) return all;
    return { plays: new Map([...all.plays, ...this.designed]), defense: new Map([...all.defense, ...this.designedDefenses]) };
  }

  /**
   * A defensive call drawn in the defense designer goes into the book (G2: the designer is where calls are made),
   * as the call stands on the board with every defender redrawn by hand. Its content form (designed-defense.ts)
   * goes in the desk's content book, so it can go on the defensive call sheet, be called from the console and be
   * played as drawn by the tick engine. Publishing the same call again replaces it with a new version.
   */
  publishDefense(callId: string | null): { readonly entry: pb.PlayEntry; readonly version: number } | { readonly refusal: string } {
    const call = this.designerCall(callId);
    const refused = dd.refuseReason(call);
    if (refused !== null) { this.changed({ ok: false, refusal: refused }); return { refusal: refused }; }
    const contentId = `ddesign:${call.id}`;
    const version = (this.designedDefenses.get(contentId)?.version ?? 0) + 1;
    let def: DesignedDefenseDef;
    try { def = designedDefenseDef(call, contentId, version, this.rules); } catch (e) {
      const refusal = `${call.name} cannot be lined up on this field: ${(e as Error).message}`;
      this.changed({ ok: false, refusal });
      return { refusal };
    }
    const coverage: pb.Part = { id: `coverage.${contentId}`, type: 'coverage', content: contentId, words: { descriptive: call.name }, units: 1 };
    const parts: Partial<Record<pb.CallSlot, string>> = { coverage: coverage.id };
    const added: pb.Part[] = [coverage];
    if (def.rushers > 4) {
      const pressure: pb.Part = { id: `pressure.${def.rushers}_man`, type: 'pressure', content: `${def.rushers}_man`, words: { descriptive: `${def.rushers} Man` }, units: 1 };
      parts.pressure = pressure.id;
      if (!this.book.book.parts.has(pressure.id)) added.push(pressure);
    }
    const entry: pb.PlayEntry = {
      id: contentId, book: 'defense', section: [call.package.name, def.rushers > 4 ? 'pressure' : 'coverage'], labels: [call.name], status: 'valid',
      parts, tags: [], role: 'base', units: 1, beats: [], situations: [], origin: `${contentId}:v${version}`,
    };
    // The coverage part keeps its first word (a word the coach renamed stays); a new part gets the default word.
    const fresh = added.filter((x) => !this.book.book.parts.has(x.id));
    let book = pb.withParts(this.book.book, fresh);
    book = book.plays.has(entry.id) ? pb.replacePlay(book, entry) : pb.addPlay(book, entry);
    const entries = new Map(this.book.words.entries);
    for (const x of fresh) entries.set(x.id, pb.entryFor(x, this.book.words.family));
    this.book = { ...this.book, book, words: { ...this.book.words, entries } };
    this.designedDefenses.set(contentId, def);
    this.changed({ ok: true, notes: [`${call.name} is in the playbook as version ${version}: it can go on the defensive call sheet and be called in games.`] });
    this.onDefensePublished?.(entry.id, version);
    return { entry, version };
  }

  /**
   * A published defensive call by its playbook id or by the versioned id a call carries (`ddesign:<call id>@v<n>`):
   * the designer call of the latest version, with the versioned id. The tick engine's lookup for drawn defenses.
   */
  designedDefense(id: string): dd.DefensiveCall | undefined {
    const at = id.lastIndexOf('@v');
    return this.designedDefenses.get(at > 0 ? id.slice(0, at) : id)?.call;
  }

  /** The published version of a designer call, or null when it is not in the book. */
  publishedDefenseVersion(callId: string): number | null {
    return this.designedDefenses.get(`ddesign:${callId}`)?.version ?? null;
  }

  /**
   * A console entry for a book play, built through the sheet bridge like every sheet call (labels, tags, keys).
   * Null when the book cannot run it. A play drawn during a game was never repped as a whole: it is "shaky" (G5.4.1).
   */
  consoleEntry(playId: string, entryId: string, shaky: boolean, unit: DraftUnit = 'offense'): SheetEntry | null {
    const sheet = this.week.plans[unit].sheet;
    const box = sheet.boxes[0];
    if (!box) return null;
    const holder: gp.Sheet = { ...sheet, boxes: [{ ...box, id: 'one', entries: [{ id: entryId, call: { playId, tags: [] } }] }], wristband: [] };
    const e = toConsoleSheet(holder, { book: this.contentBook() }).sheet.boxes[0]?.entries[0];
    return e ? { ...e, id: entryId, ...(shaky ? { readiness: 'shaky' as const, onBand: false, signal: false } : {}) } : null;
  }

  playbookSource(side: DeskSide): Omit<PlaybookInput, 'teamId' | 'side' | 'filter'> {
    return {
      book: this.book.book, words: this.book.words, template: this.template(side), holder: this.holder, links: this.book.links,
      // N3 call records and G5.4.1 estimates are not kept by the season yet: no usage shown.
      usage: () => undefined, cutoffS: this.cutoffS(),
      ...(this.book.folders ? { folders: this.book.folders } : {}),
    };
  }

  playbookView(side: DeskSide, filter: PlaybookFilter): PlaybookView {
    return buildPlaybookView({ ...this.playbookSource(side), teamId: this.options.teamId, side, filter });
  }

  runPlaybook(side: DeskSide, cmd: PlaybookCommand): DeskResult {
    const r = runPlaybookCommand(this.book, {
      holder: this.holder, side, validate: () => ({ ok: true, failures: [] }), stamp: ++this.stamp, newId: `pb.${++this.seq}`, userId: USER_ID,
    }, cmd);
    if (!r.ok) return this.changed({ ok: false, refusal: r.refusal });
    this.book = r.state;
    return this.changed(r.file === undefined ? { ok: true, notes: r.notes } : { ok: true, notes: r.notes, file: r.file });
  }

  // ---------------------------------------------------------------- install board (G5)

  private installDays(mode: InstallMode): InstallInput['days'] {
    if (mode === 'camp') {
      const n = knowledge.knowledgeNumbers();
      return knowledge.defaultCampCycle(n).map((d, i) => ({ id: `camp${i + 1}`, label: d.install === null ? `Camp ${i + 1}, situational` : `Camp ${i + 1}, install ${d.install}` }));
    }
    return Array.from({ length: normalPracticeDays(this.rules) }, (_, i) => ({ id: `practice${i + 1}`, label: `Practice ${i + 1}` }));
  }

  installSource(side: DeskSide, mode: InstallMode): Omit<InstallInput, 'teamId' | 'side' | 'mode'> {
    const s = this.install[side];
    return {
      holder: this.holder, days: this.installDays(mode), units: installUnits(this.book.book, this.book.words, side), placed: s.placed,
      players: [], estimate: () => null, difficulty: () => 1, alwaysUp: s.alwaysUp,
    };
  }

  installView(side: DeskSide, mode: InstallMode): InstallView {
    return buildInstallView({ ...this.installSource(side, mode), teamId: this.options.teamId, side, mode });
  }

  runInstall(side: DeskSide, mode: InstallMode, cmd: InstallCommand): DeskResult {
    const src = this.installSource(side, mode);
    const r = runInstallCommand(this.install[side], {
      holder: this.holder, side, units: src.units, days: src.days.filter((d) => !d.removed).map((d) => d.id), newId: `install.${++this.seq}`, userId: USER_ID,
    }, cmd);
    if (!r.ok) return this.changed({ ok: false, refusal: r.refusal });
    this.install[side] = r.state;
    return this.changed({ ok: true, notes: r.notes });
  }

  // ---------------------------------------------------------------- defensive call designer (G-91)

  /** The calls the designer opens: the designer's own drawn calls (G2, football-content DESIGNER_CALLS). */
  designerCalls(): readonly { readonly id: string; readonly name: string }[] {
    return dd.DESIGNER_CALLS.map((c) => ({ id: c.id, name: c.name }));
  }

  /** A designer call with the defenders the user redrew by hand put in (a redrawn call is the user's). */
  designerCall(callId: string | null): dd.DefensiveCall {
    const base = dd.DESIGNER_CALLS.find((c) => c.id === callId) ?? dd.DESIGNER_CALLS[0]!;
    const edits = this.ddEdits.get(base.id);
    if (!edits || Object.keys(edits).length === 0) return base;
    return {
      ...base, source: 'user',
      slots: base.slots.map((x) => { const e = edits[x.id]; return e ? { ...x, ...(e.job ? { job: e.job } : {}), ...(e.align ? { align: e.align } : {}) } : x; }),
    };
  }

  /** O3.2.1 view of a designer call against a scout look; unknown ids fall back to the first call and look. */
  defenseDesigner(q: { readonly callId: string | null; readonly lookId: string | null; readonly slot: string | null; readonly family: RunFamilyId }): DefenseDesignerView {
    const call = this.designerCall(q.callId);
    const look = dd.LOOKS.find((l) => l.id === q.lookId) ?? dd.LOOKS[0]!;
    const view = defenseDesignerView(dd as unknown as DefenseDesignerCore, { call, lookId: look.id, rules: this.rules, selectedSlot: q.slot, family: q.family, hours: null });
    const edits = this.ddEdits.get(call.id) ?? {};
    const pub = this.designedDefenses.get(`ddesign:${call.id}`);
    const unpublished = pub !== undefined && JSON.stringify(pub.call.slots) !== JSON.stringify(call.slots);
    return { ...view, calls: this.designerCalls(), redrawn: Object.keys(edits), canUndo: this.ddUndo.some((u) => u.callId === call.id), published: pub?.version ?? null, unpublished };
  }

  /**
   * Redraw one defender by hand (O3.2.1): a rush into the gap nearest the point, a zone drop to the window the point is in,
   * man on the receiver pressed, or a new alignment where he is dropped. The point is in the board's yards (depth past
   * the line, lateral right-positive), on the look shown. The drawing becomes his job in the call for every look.
   */
  drawDefender(callId: string | null, lookId: string | null, slot: string, draw: DefenderDraw): DeskResult {
    const call = this.designerCall(callId);
    const look = dd.LOOKS.find((l) => l.id === lookId) ?? dd.LOOKS[0]!;
    if (!call.slots.some((x) => x.id === slot)) return this.changed({ ok: false, refusal: `no defender ${slot} in ${call.name}` });
    if (draw.kind === 'clear') {
      // Take back everything drawn for him: his job and alignment as the call had them (undoable).
      const all = { ...(this.ddEdits.get(call.id) ?? {}) };
      if (all[slot] === undefined) return this.changed({ ok: false, refusal: `nothing drawn for ${slot}` });
      this.ddUndo.push({ callId: call.id, slot, before: all[slot] });
      delete all[slot];
      this.ddEdits.set(call.id, all);
      return this.changed({ ok: true, notes: [] });
    }
    const reading = dd.readLook(look);
    const f = dd.fieldGeometry(this.rules);
    let patch: DefenderEdit;
    switch (draw.kind) {
      case 'rush': {
        let best: { gap: dd.Gap; side: 'left' | 'right'; d: number } | null = null;
        for (const side of ['left', 'right'] as const) for (const g of reading.line[side].gaps) {
          const d = Math.abs(g.y - draw.at[1]);
          if (best === null || d < best.d) best = { gap: g.gap, side, d };
        }
        if (best === null) return this.changed({ ok: false, refusal: 'no gap on this look' });
        patch = { job: { kind: 'rush', gap: best.gap, side: best.side } };
        break;
      }
      case 'zone': {
        const [d, y] = draw.at;
        let best: { area: dd.ZoneArea; side: 'left' | 'right' | null; score: number } | null = null;
        for (const area of ZONE_AREAS) for (const side of CENTRED_AREAS.has(area) ? [null] : (['left', 'right'] as const)) {
          const r = dd.zoneRect(area, side, 0, f);
          const inside = y >= r.y0 && y <= r.y1 && d >= r.d0 && d <= r.d1;
          // Inside a window: the smallest one wins (a hook spot is a hook, not deep middle); outside all: the nearest centre.
          const score = inside ? (r.y1 - r.y0) * (r.d1 - r.d0) : 1e6 + Math.hypot((r.y0 + r.y1) / 2 - y, (r.d0 + r.d1) / 2 - d);
          if (best === null || score < best.score) best = { area, side, score };
        }
        patch = { job: best!.side === null ? { kind: 'zone', area: best!.area } : { kind: 'zone', area: best!.area, side: best!.side } };
        break;
      }
      case 'man': {
        const p = look.players.find((x) => x.role === draw.target);
        if (!p || !reading.eligible.includes(p)) return this.changed({ ok: false, refusal: `${draw.target} is not an eligible receiver` });
        let target: dd.ManTarget;
        if (reading.backs.includes(p)) target = 'back';
        else {
          const side = reading.receivers.left.includes(p) ? 'left' : 'right';
          target = { n: reading.receivers[side].indexOf(p) + 1, side };
        }
        patch = { job: { kind: 'man', target, technique: 'off' } };
        break;
      }
      case 'move':
        patch = { align: { kind: 'spot', px: Math.round(draw.at[0] * 2) / 2, py: Math.round(draw.at[1] * 2) / 2 } };
        break;
    }
    const all = this.ddEdits.get(call.id) ?? {};
    this.ddUndo.push({ callId: call.id, slot, before: all[slot] });
    this.ddEdits.set(call.id, { ...all, [slot]: { ...all[slot], ...patch } });
    return this.changed({ ok: true, notes: [] });
  }

  /** Undo the last hand drawing on this call. */
  undoDefender(callId: string | null): DeskResult {
    const id = this.designerCall(callId).id;
    for (let i = this.ddUndo.length - 1; i >= 0; i--) {
      const u = this.ddUndo[i]!;
      if (u.callId !== id) continue;
      this.ddUndo.splice(i, 1);
      const all = { ...(this.ddEdits.get(id) ?? {}) };
      if (u.before === undefined) delete all[u.slot]; else all[u.slot] = u.before;
      this.ddEdits.set(id, all);
      return this.changed({ ok: true, notes: [] });
    }
    return this.changed({ ok: false, refusal: 'nothing to undo' });
  }

  /** Put a call back as the designer drew it (every hand drawing on it removed; undoable one defender at a time). */
  resetDefenders(callId: string | null): DeskResult {
    const id = this.designerCall(callId).id;
    const all = this.ddEdits.get(id) ?? {};
    for (const [slot, before] of Object.entries(all)) this.ddUndo.push({ callId: id, slot, before });
    this.ddEdits.delete(id);
    return this.changed({ ok: true, notes: [] });
  }
}

/** One defender redrawn by hand: his job, his alignment, or both. */
export interface DefenderEdit { readonly job?: dd.Job; readonly align?: dd.Align }
/** A hand drawing on the defensive board, in its yards (depth past the line, lateral right-positive). */
export type DefenderDraw =
  | { readonly kind: 'rush' | 'zone' | 'move'; readonly at: readonly [number, number] }
  | { readonly kind: 'clear' }
  | { readonly kind: 'man'; readonly target: string };
const ZONE_AREAS: readonly dd.ZoneArea[] = ['deepMiddle', 'deepHalf', 'deepThird', 'deepQuarter', 'insideQuarter', 'flat', 'curlFlat', 'hook', 'hole'];
const CENTRED_AREAS: ReadonlySet<dd.ZoneArea> = new Set(['deepMiddle', 'hole']);
