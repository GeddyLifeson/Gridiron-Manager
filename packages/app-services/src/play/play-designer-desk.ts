// The seat's play designer (G-90; O3.1, O3.7): the screen service's ports bound to football-lang `designer`
// with the season's rule set, so a drawn play is snapped, read out, validated and published by the real rules.
//
// What is bound: edits (applyEdit), validation (validateDraft with the rule set and the legality + designer
// parameters), publishing, snapping, the alignment readout and field lines from the rule set's landmarks,
// route names from the F6 route tree (football-content full.ROUTE_TREE), personnel choices the designer can seat.
//
// Looks for the Against tab: each of the defensive designer's calls (football-content DESIGNER_CALLS) lined up
// against the drawn formation by the defensive designer's own resolver, grey markers only (O3.1.1).
// The test bench (O3.1.4): the draft in the content's form (designed-play.ts) run on the tick engine against the
// chosen defensive calls, with the next seat game's teams (`benchSetup`; the season's rosters are placeholders,
// G-17, so no true value reaches it). Without a scheduled game the bench says so.
//
// Not bound yet, and shown as empty rather than made up:
// - missing positions: the season's rosters are placeholders (G-17), so the roster check finds none;
// - the motion and concept part lists: a content motion or concept is several slot paths, and a part choice is one
//   edit; the user draws them.
// Parts list: personnel the designer can seat, every content formation (football-content full ALL_FORMATIONS, with
// its alignments), the team book's protections and tags, and the QB's drop.
// Hours: the E7 ledger does not feed the strip yet. PLACEHOLDER: hours left are the coach's awake hours of the
// week less the design hours charged here. The hours belong to the week they were charged in (`weekKey`): a new
// week starts them again (E7.1.1), and the career save keeps them with their week.
// Career save (Marlon, 2026-11-29): the published versions, the open draft (published or not, with its version
// history, so a half-drawn play is still there after a load) and the week's design hours. The undo list is not
// kept: a loaded draft starts with no undo steps, as any editor reopened.
import { defenseDesigner as dd, full } from '@gm/football-content';
import { designer, legality } from '@gm/football-lang';
import { resolveRuleSet } from '@gm/rules-data';
import type { ParamTable, RuleSet } from '@gm/schema';
import { openSession, playOf, send, type DesignerCommand, type DesignerState } from '../play-designer/session.ts';
import { designerView, type DesignerView } from '../play-designer/view.ts';
import type { CoreEdit, DesignerPorts, FieldLines, HashSpot, HoursStrip, LookOption, MessageLike, PartKind, PartOption, PlayLike, PointLike, Yd2 } from '../play-designer/types.ts';
import { awakeWeekHours } from './team-delegation.ts';
import { season as seasons } from '@gm/world';
import type { GameDeps, GameInput, GameSituation } from '@gm/schema';
import { contentBook } from '../coach-calling/content.ts';
import { defenseCall, offenseCall } from '../coach-calling/build.ts';
import type { LineupFor } from '../commands/game-calling/index.ts';
import { runBench, type BenchReport, type BenchSide } from '../play-bench/bench.ts';
import type { BenchForm, BenchReportLike } from '../play-designer/types.ts';
import { designedPlayDef } from './designed-play.ts';
import { decodeDeskValue, encodeDeskValue } from './desk-save.ts';
import type * as editor from '../editor/index.ts';

type Draft = designer.PlayDraft;
type BenchDepsBase = Parameters<typeof runBench>[1]['base'];
type Edit = designer.PlayEdit;
/** The designer drafts behave as the screen service's plays (same fields, the content's own types). */
type P = Draft & PlayLike;

const FT_PER_YD = 3;
/** Personnel groups the designer offers (G1.1.1 codes, backs then tight ends); only those it can seat are listed. */
const PERSONNEL = ['00', '01', '02', '10', '11', '12', '13', '20', '21', '22', '23', '31', '32'] as const;
/** Behaviours the designer's own checks know (football-lang designer validate.ts sets), plus standing still. */
const LINE_BEHAVIORS = ['pass_block', 'chip_block', 'run_block', 'block', 'pull', 'stand'] as const;
/** Drop depths offered for the QB (G1.3 quarterback rules); the draft's own action and read are kept. */
const DROP_STEPS = [1, 3, 5, 7] as const;
const BACK_BEHAVIORS = ['route', 'release', 'option_route', 'screen_release', 'pass_block', 'chip_block', 'run_block', 'lead_block', 'block', 'stand'] as const;

export interface PlayDesignerDeskOptions {
  readonly ruleSetId: string;
  /** Game-calendar label for a published version ("2026, week 3"). */
  readonly calendarLabel: () => string;
  /** True during a game (O3.1.4: the bench is off). */
  readonly inGame?: () => boolean;
  /** The team book's parts (protections and tags offered in the parts list). */
  readonly bookParts?: () => Iterable<{ readonly id: string; readonly type: string; readonly words: { readonly descriptive: string } }>;
  /** A published version goes to the playbook (FootballDesk.addDesigned). */
  readonly onPublish?: (play: designer.PlayDraft, version: number) => void;
  /** What the test bench runs on: the next seat game (SeasonPlay.benchSetup); null when the seat has no game coming. */
  readonly benchSetup?: () => BenchSetup | null;
  /** The game week the hours are charged in ("2026:regular:3"); a new key starts the week's design hours again. */
  readonly weekKey?: () => string;
}

/** The season side of a bench session (SeasonPlay.benchSetup). */
export interface BenchSetup {
  readonly input: GameInput;
  readonly deps: GameDeps;
  /** The seat's side in that game; the bench runs the seat on offense. */
  readonly side: 0 | 1;
  readonly lineup: LineupFor;
  readonly opponentLineup: LineupFor;
}

/** One published version; the host's `onPublish` puts it in the playbook. */
export interface PublishedPlay { readonly play: Draft; readonly version: number; readonly label: string }

/** The designer in a career save: the versions published and the draft counter, so a new draft never reuses the id of a published play. */
export interface PlayDesignerSave {
  readonly seq: number;
  readonly published: unknown;
  /** The open draft: its id, value (canonical JSON), versions and base. Absent in saves made before 2026-11-29. */
  readonly draft?: DesignerDraftSave;
  /** Design hours charged this week and the week they belong to. Absent in older saves (none charged). */
  readonly hours?: { readonly week: string | null; readonly usedH: number };
}

/** The open draft in the save (editor Draft without its undo and redo lists). */
export interface DesignerDraftSave { readonly id: string; readonly json: string; readonly versions: readonly editor.Version[]; readonly base: number }

export class PlayDesignerDesk {
  readonly rules: RuleSet;
  private readonly params: ParamTable;
  private readonly templates: designer.RouteTemplate[];
  private state: DesignerState<P>;
  private seq = 0;
  private usedH = 0;
  /** The week `usedH` was charged in (null before any week key is known). */
  private hoursWeek: string | null = null;
  /** Bumped when something the career save keeps changed (the draft, the hours, a version), not on a selection or pen stroke. */
  saveVersion = 0;
  private lookCache: { readonly key: string; readonly looks: LookOption[] } | null = null;
  /** Bumped on every command, so the screen redraws. */
  version = 0;
  readonly published: PublishedPlay[] = [];
  readonly ports: DesignerPorts<P, Edit>;

  constructor(private readonly o: PlayDesignerDeskOptions) {
    this.rules = resolveRuleSet(o.ruleSetId);
    this.params = legality.paramTableOf([legality.PARAMS, designer.PARAMS]);
    this.templates = [...full.ROUTE_TREE.values()].map((r) => ({ name: r.name, points: r.points.map((q) => [q.px, q.out] as Yd2) }));
    this.ports = this.bind();
    this.state = openSession(this.fresh('11'));
  }

  private fresh(personnel: string): P {
    return designer.newDraft(`design.${++this.seq}`, personnel, 'user', this.o.calendarLabel()) as P;
  }

  private landmarks(): designer.Landmarks {
    return designer.landmarksOf(this.rules, this.rules.num('field.width_ft') / FT_PER_YD);
  }

  private bind(): DesignerPorts<P, Edit> {
    const params = this.params, rules = this.rules;
    const lines = (hash: HashSpot): FieldLines => {
      const l = this.landmarks();
      const s = designer.sidelines(l, hash);
      const n = l.numbersFromSidelineYd;
      return {
        sidelines: [s.left, s.right],
        hashes: [s.left + l.hashFromSidelineYd, s.right - l.hashFromSidelineYd],
        numbers: n === null ? null : [s.left + n, s.right - n],
      };
    };
    const desk = this;
    return {
      get looks() { return desk.looksFor(playOf(desk.state)); },
      reduce: (play, edit) => designer.applyEdit(play, edit as Edit) as P,
      validate: (play) => designer.validateDraft(play, { rules, params }) as readonly MessageLike[],
      publish: (play, messages, opts) => {
        const r = designer.publishDraft(play, messages as readonly designer.DesignMessage[], { confirmIllegal: opts.confirmIllegal, previous: opts.previous });
        return r.kind === 'published' ? { ...r, play: r.play as P } : r;
      },
      snap: (raw, free) => designer.snapAlignment(raw, params, free),
      snapPath: (from, path) => designer.snapPath(from, path as readonly designer.DrawnPoint[], params) as PointLike[],
      readout: (at, onLine, slots, hash) => designer.alignmentReadout(at, onLine, slots as readonly designer.DesignSlot[], this.landmarks(), hash),
      recognizeRoute: (from, path) => designer.recognizeRoute(from, path as readonly designer.DrawnPoint[], this.templates, params),
      fieldLines: lines,
      behaviors: (role) => (designer.isLineSlot(role) ? LINE_BEHAVIORS : BACK_BEHAVIORS),
      partOptions: (kind: PartKind, play: P): readonly PartOption<Edit>[] => this.partOptions(kind, play),
      partValue: (kind: PartKind, play: P): string | null => this.partValue(kind, play),
      missingPositions: () => [],
      ...(this.o.benchSetup ? {
        benchDefenses: [...contentBook().defense.values()].map((x) => ({ id: x.id, label: x.name })),
        runBench: (play: P, form: BenchForm, inGame: boolean): BenchReportLike => this.runBench(play, form, inGame),
      } : {}),
      hours: (): HoursStrip => ({ usedThisWeekH: this.hoursUsed(), leftThisWeekH: Math.max(0, awakeWeekHours() - this.hoursUsed()), owner: { kind: 'coach' }, assistants: [] }),
      calendarLabel: () => this.o.calendarLabel(),
      inGame: () => this.o.inGame?.() ?? false,
    };
  }

  private partOptions(kind: PartKind, play: Draft): PartOption<Edit>[] {
    const book = [...(this.o.bookParts?.() ?? [])];
    switch (kind) {
      case 'personnel':
        return PERSONNEL.filter((c) => designer.slotsForPersonnel(c) !== null).map((c) => ({ id: c, label: c, edit: { type: 'set_personnel', personnel: c } }));
      case 'formation':
        // The group's own formations first, then the rest (choosing one sets its personnel too).
        return [...full.ALL_FORMATIONS].filter((f) => designer.slotsForPersonnel(f.personnel) !== null)
          .sort((a, b) => Number(b.personnel === play.personnel) - Number(a.personnel === play.personnel))
          .map((f) => ({
            id: f.id, label: `${f.name} (${f.personnel})`,
            edit: { type: 'apply_formation', formation: { id: f.id, personnel: f.personnel, shotgun: f.shotgun, players: f.players.map((x) => ({ role: x.role, at: [x.px, x.py] as Yd2, onLine: x.onLine })) } },
          }));
      case 'protection':
        return book.filter((x) => x.type === 'protection').map((x) => ({ id: x.id, label: x.words.descriptive, edit: { type: 'set_protection', protection: { id: x.id, redirects: [] } } }));
      case 'tags':
        // A tag toggles: chosen again, it comes off.
        return book.filter((x) => x.type === 'tag').map((x) => ({
          id: x.id, label: play.tagsAllowed.includes(x.id) ? `${x.words.descriptive} (on)` : x.words.descriptive,
          edit: { type: 'set_tags_allowed', tags: play.tagsAllowed.includes(x.id) ? play.tagsAllowed.filter((t) => t !== x.id) : [...play.tagsAllowed, x.id] },
        }));
      case 'qb':
        return DROP_STEPS.map((n) => ({ id: `drop${n}`, label: `${n}-step drop`, edit: { type: 'set_qb', qb: { ...play.qb, dropSteps: n } } }));
      default:
        return [];
    }
  }

  /** A part in words: the book's word for a protection or tag (never its id), the QB's drop and read spelled out. */
  private partValue(kind: PartKind, play: Draft): string | null {
    const word = (id: string): string => {
      for (const x of this.o.bookParts?.() ?? []) if (x.id === id) return x.words.descriptive;
      // A part the book does not hold: its id without the type prefix, in words.
      return id.replace(/^[a-z]+\./, '').replace(/[._]+/g, ' ');
    };
    const spoken = (t: string): string => t.replace(/_/g, ' ');
    switch (kind) {
      case 'formation': {
        if (play.name.formation) return [play.name.formation, play.name.strength].filter(Boolean).join(' ');
        const f = play.formation.id ? [...full.ALL_FORMATIONS].find((x) => x.id === play.formation.id) : undefined;
        const name = f ? f.name : play.formation.id ? spoken(play.formation.id) : '';
        return name ? `${name}, strength ${play.formation.strength}` : '';
      }
      case 'protection': return play.name.protection || (play.protection ? word(play.protection.id) : '');
      case 'tags': {
        const tags = play.name.tags.length ? play.name.tags : play.tagsAllowed.map(word);
        return tags.join(', ');
      }
      case 'qb': {
        const action = play.qb.action === 'drop' ? `${play.qb.dropSteps}-step drop` : spoken(play.qb.action);
        return [action, play.qb.readType ? `${spoken(play.qb.readType)} read` : ''].filter(Boolean).join(', ');
      }
      case 'motion': return play.name.motion || play.presnap.map((x) => (x.kind === 'motion' ? `${x.role} motion` : 'shift')).join(', ');
      default: return null;
    }
  }

  /** The defensive calls aligned against this formation (the call designer's resolver); a call it cannot read is left out. */
  private looksFor(play: Draft): LookOption[] {
    const key = JSON.stringify(play.slots.map((x) => [x.role, x.at, x.onLine]));
    if (this.lookCache?.key === key) return this.lookCache.looks;
    const look: dd.OffLook = {
      id: 'drawn', name: 'Drawn formation', personnel: play.personnel, motion: null,
      players: play.slots.map((x) => ({ role: x.role, px: x.at[0], py: x.at[1], onLine: x.onLine, eligible: !designer.isLineSlot(x.role) && x.role !== 'Q' && !x.extraTackle })),
    };
    const field = dd.fieldGeometry(this.rules);
    const looks: LookOption[] = [];
    for (const call of dd.DESIGNER_CALLS) {
      try {
        const r = dd.resolve(call, look, { ballYd: 0, qbArm: 'right' }, field);
        looks.push({ id: call.id, label: call.name, markers: r.defenders.map((d) => ({ label: d.label ?? d.slot.pos, at: [d.px, d.py] as Yd2 })) });
      } catch { /* the resolver could not read this formation for that call: no look offered */ }
    }
    this.lookCache = { key, looks };
    return looks;
  }

  /** One bench session: the draft as the engine runs it, against each chosen call in turn (O3.1.4). */
  runBench(play: Draft, form: BenchForm, inGame: boolean): BenchReport | BenchReportLike {
    const setup = this.o.benchSetup?.() ?? null;
    if (setup === null) return { refusedBecause: 'no_game', runsRequested: form.runs, runsDone: 0, partial: false, seed: form.seed, overall: null, byOpponent: [], hourCharge: { actionClass: 'bench_session', hours: 0 } };
    const def = designedPlayDef(play, `draft:${play.id}`, play.version);
    const book = contentBook();
    const subject: BenchSide = {
      label: def.name,
      call: { ...offenseCall(def, setup.lineup), contentHash: designer.draftContentHash(play) },
      assignments: [],
    };
    const opponents: BenchSide[] = form.defenseIds.flatMap((id) => {
      const d = book.defense.get(id);
      return d ? [{ label: d.name, call: defenseCall(d, setup.opponentLineup), assignments: [] }] : [];
    });
    const g = setup.deps.geometry;
    const ballX = g.goalLineEastX - form.yardsToGoal;
    const situation: GameSituation = {
      gameId: 1, playNumber: 1, driveNumber: 1, playKind: 'scrimmage', period: 1, overtime: false, clockTenths: 9000,
      clockStatus: 'running', playClockAtSnapTenths: 100, offense: setup.side, attackDir: 1, down: form.down, distanceYd: form.distanceYd,
      goalToGo: form.distanceYd >= form.yardsToGoal, ballX, ballY: form.hash === 'left' ? g.hashNorthY : form.hash === 'right' ? g.hashSouthY : g.centreY,
      lineToGainX: Math.min(g.goalLineEastX, ballX + form.distanceYd), score: [0, 0], timeoutsLeft: [3, 3], insideTwoMinute: false, untimedDown: false,
    } as GameSituation;
    const { teams, environment } = setup.input;
    const { geometry, math, rules, params } = setup.deps;
    return runBench({
      subject, opponents, situation, runs: form.runs, seed: form.seed, knowledge: form.knowledge,
      // The season's rosters are placeholders (G-17): no true value of a real player reaches the bench.
      teamValues: { own: 'staff_graded', opponent: 'scouted' }, inGame,
    }, {
      base: { teams: teams as unknown as BenchDepsBase['teams'], environment, geometry, math, rules, params },
      resolverFor: () => seasons.createRealTickResolver('home', { extraPlays: (id) => (id === def.id ? def : undefined) }),
    });
  }

  view(): DesignerView { return designerView(this.state, this.ports); }

  get play(): Draft { return playOf(this.state); }

  /** Runs a screen command and carries out its effects (hours charged, versions published). */
  send(cmd: DesignerCommand<CoreEdit | Edit>): void {
    const step = send<P, Edit>(this.state, cmd as DesignerCommand<Edit>, this.ports);
    this.state = step.state;
    // Bumped first, so a host saving from inside onPublish already sees the change.
    if (step.effects.some((e) => e.kind !== 'delegate')) this.saveVersion++;
    for (const e of step.effects) {
      if (e.kind === 'charge_hours') this.charge(e.hours);
      else if (e.kind === 'published') { this.published.push({ play: e.play, version: e.version, label: e.label }); this.o.onPublish?.(e.play, e.version); }
    }
    this.version++;
  }

  /** Design hours charged in the current week (0 once the week has turned). */
  hoursUsed(): number {
    const k = this.o.weekKey?.();
    return k === undefined || k === this.hoursWeek ? this.usedH : 0;
  }

  private charge(hours: number): void {
    const k = this.o.weekKey?.();
    if (k !== undefined && k !== this.hoursWeek) { this.hoursWeek = k; this.usedH = 0; }
    this.usedH += hours;
  }

  /** A new blank draft for a personnel group (the designer's starting picture). */
  newPlay(personnel = '11'): void {
    this.state = openSession(this.fresh(designer.slotsForPersonnel(personnel) ? personnel : '11'));
    this.version++;
    this.saveVersion++;
  }

  /** The published versions, the draft counter, the open draft and the week's design hours, for the career save. */
  save(): PlayDesignerSave {
    const d = this.state.draft;
    return {
      seq: this.seq, published: encodeDeskValue(this.published),
      draft: { id: d.id, json: d.json, versions: d.versions.map((v) => ({ n: v.n, label: v.label, json: v.json })), base: d.base },
      hours: { week: this.o.weekKey?.() ?? this.hoursWeek, usedH: this.hoursUsed() },
    };
  }

  /**
   * Puts the saved versions back without publishing them again (the football desk restores its own copies), then
   * reopens the saved draft as it was (value, versions, base; no undo steps), or, in a save without one, a fresh
   * draft numbered after every saved one. The week's design hours come back with their week.
   */
  restore(save: PlayDesignerSave): void {
    const published = decodeDeskValue(save.published) as PublishedPlay[];
    this.published.splice(0, this.published.length, ...published);
    this.seq = Math.max(this.seq, save.seq);
    const d = save.draft;
    if (d) {
      const open = openSession(JSON.parse(d.json) as P);
      this.state = { ...open, draft: { id: d.id, json: d.json, past: [], future: [], versions: d.versions.map((v) => ({ ...v })), base: d.base } };
      this.version++;
    } else this.newPlay();
    if (save.hours) { this.usedH = save.hours.usedH; this.hoursWeek = save.hours.week; }
  }

  /** The week turned: design hours start again (E7.1.1 a week's hours). */
  newWeek(): void { this.usedH = 0; this.hoursWeek = this.o.weekKey?.() ?? null; this.saveVersion++; }
}

