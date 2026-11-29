// The decision record of a finished game (N3.1, N3.3.1; head-coach-nuance game wiring job B). Every last down of the
// user's side the staff priced (session `lastDownNotes`) becomes a `fourth_down` record in a DecisionLog with its
// model view (the analyst's values), its truth view (the same last down priced with the host's true chances, never
// shown in a career) and its outcome. The same calls, with how each turned out on the field, are what the people on
// his side saw (relationships `SeenCall`), and the people who saw them are the witnesses of `recordGameJudgments`.
//
// Only last downs are recorded today: tries, timeouts and challenges have no adviser price yet.
import { decisions } from '@gm/models';
import { staff as staffAi } from '@gm/coach-ai';
import type { Decision, GameEvent, GameInput, Side } from '@gm/schema';
import type { SeenCall, Witness } from '../../relationships/index.ts';
import type { GameCallingSession, LastDownNote } from './session.ts';

/** The model the values come from (models wp baseline, G-07). */
export const MODEL_ID = 'wp.baseline';
const LABEL: Readonly<Record<staffAi.LastDownChoice, string>> = { go: 'console.go', punt: 'console.punt', field_goal: 'console.fieldGoal' };

export interface GameRecordOptions {
  /** World date of the game, as the calendar's ISO day (P3.2.1). */
  readonly worldDate: string;
  /** The user's job key (S3). */
  readonly rung: string;
  /** The team whose decisions these are. */
  readonly teamId: number;
  /** The user (the head coach), credited with every fourth-down choice his rung owns. */
  readonly coachId: number;
  readonly segment: decisions.SegmentInfo;
}

export interface GameRecord {
  readonly log: decisions.DecisionLog;
  /** The calls his side saw, with their truth views and results, for `recordGameJudgments`. */
  readonly calls: readonly SeenCall[];
}

/** The unit the answer sent out on a last down. */
export function choiceOf(d: Decision): staffAi.LastDownChoice | null {
  const c = d.snappingCall;
  if (!c) return null;
  if (c.unit === 'offense') return 'go';
  if (c.unit === 'kick') return c.kickKind === 'field_goal' ? 'field_goal' : c.kickKind === 'punt' ? 'punt' : null;
  return null;
}

/**
 * How the call turned out (career players judgment `SeenResult`): a field goal made or missed; going for it kept the
 * series (the next snap is his again) or scored, or lost it on downs or a turnover. A punt is "unclear".
 */
export function resultAfter(events: readonly GameEvent[], from: number, choice: staffAi.LastDownChoice, side: Side): 'worked' | 'failed' | 'unclear' {
  if (choice === 'punt') return 'unclear';
  for (let i = from + 1; i < events.length; i++) {
    const e = events[i]!;
    if (e.type === 'drive_ended' && e.drive.side === side) {
      const r = e.drive.result;
      if (choice === 'field_goal') return r === 'field_goal' ? 'worked' : r === 'missed_field_goal' ? 'failed' : 'unclear';
      return r === 'touchdown' ? 'worked' : r === 'downs' || r === 'turnover' ? 'failed' : 'unclear';
    }
    if (choice === 'go' && e.type === 'decision_requested' && e.request.side === side && e.request.type === 'snapping_call') return 'worked';
  }
  return 'unclear';
}

function staffEstimates(n: LastDownNote): readonly { optionId: string; wp: number }[] | null {
  const line = n.advice.unleaned;
  return line?.estimates ?? null;
}

/** The decision record of a finished session: the log and the calls his side saw. */
export function gameRecord(session: GameCallingSession, o: GameRecordOptions): GameRecord {
  const log = decisions.DecisionLog.create(o.segment);
  const calls: SeenCall[] = [];
  const side = session.userSide;
  const events = session.events;
  const madeAt = new Map<number, number>();
  events.forEach((e, i) => { if (e.type === 'decision_made' && e.decision.side === side) madeAt.set(e.decision.requestId, i); });
  const notes = [...session.lastDownNotes.values()].sort((a, b) => a.requestId - b.requestId);
  for (const n of notes) {
    const at = madeAt.get(n.requestId);
    if (at === undefined) continue;
    const d = (events[at] as Extract<GameEvent, { type: 'decision_made' }>).decision;
    const chosen = choiceOf(d);
    if (chosen === null) continue;
    const own = session.headCoachLastDown(n.requestId);
    const actor: decisions.DecisionRecord['actor'] = own !== null ? { kind: 'user', personId: o.coachId } : { kind: d.actor.kind, personId: d.actor.personId };
    const s = n.situation;
    const id = `g${s.gameId}-r${n.requestId}`;
    const a = n.advice;
    const record = decisions.makeRecord({
      id, time: { worldDate: o.worldDate, gameId: s.gameId, playIndex: s.playNumber, period: s.period, gameClockTenths: s.clockTenths },
      actor, rung: o.rung, type: 'fourth_down', owner: 'I5', teamId: o.teamId,
      situation: { down: s.down, distanceYd: s.distanceYd, ballX: s.ballX, attackDir: s.attackDir, score: [...s.score], period: s.period, clockTenths: s.clockTenths, timeoutsLeft: [...s.timeoutsLeft] },
      options: staffAi.LAST_DOWN_CHOICES.map((c) => ({ optionId: c, labelKey: LABEL[c], detail: null })),
      chosen,
      information: [{
        source: 'staff.advisor_line', viewed: own !== null, modelLacks: null,
        // Plan item 1: the line as said (leaned) and before his lean; the true values are only in the truth view.
        value: decisions.freezeJson({ analystId: a.analystId, lean: a.lean, said: a.line, unleaned: a.unleaned }) as decisions.JsonValue,
      }],
      timeTaken: { tenthsFromPrompt: 0, playClockLeftTenths: d.acceptedAtPlayClockTenths },
      attribution: decisions.attribute({ type: 'fourth_down', actor, rungOwns: new Set(['fourth_down']), deciderPersonId: o.coachId, bossPersonId: null }),
      notMade: false, supersedes: null, snapshotId: null, violationLogId: null,
    });
    log.appendDecision(record);
    let truthView: decisions.TruthView | null = null;
    const est = staffEstimates(n);
    if (n.truth && est) {
      const options: decisions.EvaluatedOption[] = [];
      for (const t of n.truth.options) {
        const e = est.find((x) => x.optionId === t.optionId);
        if (!e) continue;
        options.push({ optionId: t.optionId, staff: { value: e.wp, se: t.se, sparse: false }, truth: { value: t.wp, se: t.se, sparse: false } });
      }
      if (options.length >= 2 && options.some((x) => x.optionId === chosen)) {
        const r = decisions.scoreGameManagement({ modelId: MODEL_ID, options, chosen, information: record.information });
        log.appendModelView(id, r.view);
        log.appendTruthView(id, r.truth);
        truthView = r.truth;
      }
    }
    const result = resultAfter(events, at, chosen, side);
    log.appendOutcome(id, { result: { seen: result }, luck: null });
    calls.push({ decisionId: id, chosen, truth: truthView, result });
  }
  return { log, calls };
}

/**
 * The people on his side who saw the game: every player on his team's game roster (football intelligence as their
 * knowledge, D4) and his staff (evaluation as a 0 to 1 share). Facets are not on the game input: empty (neutral).
 * `coachRegard` is the coach's standing with players when a record is new (E5): neutral 0.5 until it is wired.
 */
export function gameWitnesses(input: GameInput, side: Side, chart: staffAi.StaffChart | null): Witness[] {
  const out: Witness[] = [];
  for (const p of input.teams[side].players) {
    const fi = (p.attributes as Record<string, number | undefined>)['football_intelligence'];
    out.push({ personId: p.playerId, knowledge: fi === undefined ? 0.5 : fi / 100, facets: {}, coachRegard: 0.5 });
  }
  for (const m of chart?.members ?? []) out.push({ personId: m.personId, knowledge: staffAi.zShare(m.profile.behavior.evaluation), facets: {}, coachRegard: 0.5 });
  return out;
}
