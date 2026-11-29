// Coaching school screen (G-94: N5.1, N5.3 to N5.6). The curriculum map with lesson states, the drill
// records, and "My development" (the current work-on card, patterns over the career, duty offers).
// Draws read-model data only; holds no football logic. Prerequisites are shown, never enforced.
import { useEffect, useRef, useState } from 'react';
import TEXT from './text.json';
import { SCHOOL_TABS, type Accuracy, type CallAnswer, type CallDrill, type DrillsData, type DevelopmentPage, type KneelAnswer, type KneelDrill, type MapCourse, type SchoolData, type SchoolTab, type WorkOnCard } from './types.ts';

const STRINGS: Record<string, string> = (TEXT as { strings: Record<string, string> }).strings;

/** School text by id with `{slot}` filled; an unknown id shows itself so a gap is visible (O6.6.1). */
export function st(id: string, slots: Record<string, string | number> = {}): string {
  const s = STRINGS[id];
  if (s === undefined) return id;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in slots ? String(slots[k]) : m));
}

export const schoolTextIds = (): string[] => Object.keys(STRINGS);

export function parseTab(v: unknown): SchoolTab {
  return typeof v === 'string' && (SCHOOL_TABS as readonly string[]).includes(v) ? (v as SchoolTab) : 'lessons';
}

const counts = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');

function Course({ course, onOpenLesson }: { course: MapCourse; onOpenLesson?: (id: string) => void }) {
  return (
    <section className="gm-school-course" data-course={course.id}>
      <h3>{course.order}. {course.title} <span className="gm-school-course-state">{st(`school.course.${course.state}`)}</span></h3>
      <ol>
        {course.lessons.map((l) => (
          <li key={l.id} data-lesson={l.id} data-state={l.state}>
            <button type="button" onClick={() => onOpenLesson?.(l.id)}>{l.title}</button>
            {' '}<span>{st(`school.state.${l.state}`)}</span>{' '}<span>{st('school.minutes', { m: l.minutes })}</span>
            {l.prerequisites.length > 0 && <div className="gm-school-prereq">{st('school.prereq', { list: l.prerequisites.join(', ') })}</div>}
            {!l.gradable && <div className="gm-school-nopack">{st('school.no_pack')}</div>}
            {l.otherLevel && <div className="gm-school-level">{st('school.other_level')}</div>}
            {l.flaggedTerms.map((t) => <div key={t.id} className="gm-school-flag" data-term={t.id}>{st('school.flagged', { term: t.id, status: t.status })}</div>)}
          </li>
        ))}
      </ol>
    </section>
  );
}

function AccuracyList({ rows }: { rows: Accuracy[] }) {
  if (rows.length === 0) return <p>{st('school.drill.none')}</p>;
  return <ul>{rows.map((r) => <li key={r.key}>{st('school.drill.accuracy', { key: r.key, correct: r.correct, n: r.n })}</li>)}</ul>;
}

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

/** The kneel-down card (N5.3.3): answer, then the worked answer step by step. */
export function KneelCardView({ drill, onAnswer }: { drill: KneelDrill; onAnswer?: (a: KneelAnswer) => void }) {
  const c = drill.card, last = drill.last;
  return (
    <div className="gm-school-kneel" data-problem={c.id}>
      <p>{st('school.kneel.card', { clock: clock(c.clockS), down: c.down, to: c.opponentTimeouts, per: c.timeoutsPerHalf })}</p>
      {c.pastTwoMinute ? <p>{st('school.kneel.past_two')}</p> : <p>{st('school.kneel.before_two')}</p>}
      <p>{st('school.kneel.question')}</p>
      <div className="gm-school-kneel-answers">
        {Array.from({ length: 5 - c.down }, (_, i) => i + 1).map((k) => (
          <button key={k} type="button" data-answer={`yes-${k}`} onClick={() => onAnswer?.({ canKneelOut: true, kneels: k })}>{st('school.kneel.yes', { k })}</button>
        ))}
        <button type="button" data-answer="no" onClick={() => onAnswer?.({ canKneelOut: false, kneels: 0 })}>{st('school.kneel.no')}</button>
      </div>
      {last && (
        <section className="gm-school-kneel-review" data-correct={last.correct}>
          <h4>{st(last.correct ? 'school.kneel.right' : 'school.kneel.wrong', { id: last.problem.id })}</h4>
          <p>{last.plan.canKneelOut ? st('school.kneel.answer_yes', { k: last.plan.kneels }) : st('school.kneel.answer_no', { left: clock(last.plan.clockLeftS) })}</p>
          <ol>{last.plan.steps.map((s) => <li key={s.down}>{st(`school.kneel.step.${s.stop}`, { down: s.down, at: clock(s.clockAtSnap), after: clock(s.clockAfterPlay), next: clock(s.clockAtNextSnap) })}</li>)}</ol>
        </section>
      )}
    </div>
  );
}

/** Seconds since the card was shown, from the screen's own clock (the drill's only clock; the host never reads one). */
function useRepTimer(cardId: string | null, now: () => number): { readonly shown: number; readonly since: () => number } {
  const start = useRef(now());
  const [t, setT] = useState(0);
  useEffect(() => {
    start.current = now();
    setT(0);
    if (cardId === null) return undefined;
    const h = setInterval(() => setT((now() - start.current) / 1000), 100);
    return () => clearInterval(h);
  }, [cardId, now]);
  return { shown: t, since: () => (now() - start.current) / 1000 };
}

const PERF_NOW = (): number => performance.now();

/** The call-speed rep (N5.3.1): the situation, a running count, the sheet's boxes; the last rep's grade below. */
export function CallCardView({ drill, onCall, now = PERF_NOW }: { drill: CallDrill; onCall?: (a: CallAnswer) => void; now?: () => number }) {
  const c = drill.card;
  const timer = useRepTimer(c?.id ?? null, now);
  const elapsed = timer.shown;
  const last = drill.last;
  return (
    <div className="gm-school-call">
      {c === null ? <p data-call-empty>{st('school.call.no_sheet')}</p> : (
        <div data-call={c.id}>
          <p>{st('school.call.card', {
            rep: c.rep, reps: c.reps, q: c.situation.quarter, clock: clock(c.situation.clockS), down: c.situation.down, dist: c.situation.distance,
            where: c.situation.toGoal > 50 ? st('school.call.own', { yd: 100 - c.situation.toGoal }) : st('school.call.opp', { yd: c.situation.toGoal }),
            score: c.situation.scoreDiff > 0 ? `+${c.situation.scoreDiff}` : String(c.situation.scoreDiff),
          })}</p>
          <p>{st(c.radio ? 'school.call.window_radio' : 'school.call.window_signal', { s: c.windowS })}</p>
          <p className="gm-school-call-elapsed" data-late={elapsed > c.windowS}>{st('school.call.elapsed', { s: elapsed.toFixed(1) })}</p>
          <div className="gm-school-call-boxes">
            {c.boxes.map((b) => (
              <section key={b.id} data-box={b.id}><h4>{b.title}</h4>
                {b.entries.map((e) => <button key={e.id} type="button" data-call-entry={`${b.id}/${e.id}`} onClick={() => onCall?.({ boxId: b.id, entryId: e.id, seconds: timer.since() })}>{e.label}</button>)}
              </section>
            ))}
          </div>
        </div>
      )}
      {last && (
        <section className="gm-school-call-review" data-late={last.late} data-section={last.correctSection}>
          <p>{st(last.late ? 'school.call.late' : 'school.call.on_time', { label: last.label, s: last.seconds.toFixed(1), d: last.deadline.toFixed(1) })}</p>
          <p>{last.correctSection ? st('school.call.section_right', { section: last.sectionTitle ?? '' }) : last.sectionTitle ? st('school.call.section_wrong', { section: last.sectionTitle }) : st('school.call.section_none')}</p>
          <p>{st(`school.call.result.${last.result}`, { yd: last.gainedYd })}</p>
          {last.session && <p data-call-session>{st('school.call.session', { median: last.session.median.toFixed(1), worst: last.session.worst.toFixed(1), late: last.session.late, share: Math.round(last.session.correctShare * 100) })}</p>}
        </section>
      )}
      <p className="gm-school-note">{st('school.call.note')}</p>
    </div>
  );
}

function Drills({ d, kneel, onKneel, call, onCall }: { d: DrillsData; kneel?: KneelDrill; onKneel?: (a: KneelAnswer) => void; call?: CallDrill; onCall?: (a: CallAnswer) => void }) {
  return (
    <div className="gm-school-drills">
      <section data-drill="call_speed"><h3>{st('school.drill.call_speed')}</h3>
        {d.callSpeed.length === 0 ? <p>{st('school.drill.none')}</p> : <ul>{d.callSpeed.map((s) => <li key={s.session}>{st('school.drill.session', { n: s.session, median: s.median.toFixed(1), worst: s.worst.toFixed(1) })}</li>)}</ul>}
        {call && <CallCardView drill={call} onCall={onCall} />}
      </section>
      <section data-drill="recognition"><h3>{st('school.drill.recognition')}</h3>
        <AccuracyList rows={d.recognition.byFamily} />
        {d.recognition.mostMissed && <p>{st('school.drill.most_missed', { key: d.recognition.mostMissed })}</p>}
      </section>
      <section data-drill="protection"><h3>{st('school.drill.protection')}</h3><AccuracyList rows={d.protection} /></section>
      <section data-drill="clock"><h3>{st('school.drill.clock')}</h3><AccuracyList rows={d.clock} />{kneel && <KneelCardView drill={kneel} onAnswer={onKneel} />}</section>
    </div>
  );
}

export function WorkOn({ card, onOpenLesson }: { card: WorkOnCard | null; onOpenLesson?: (id: string) => void }) {
  if (!card) return <section className="gm-school-workon"><h3>{st('school.work_on')}</h3><p>{st('school.work_on.none')}</p></section>;
  return (
    <section className="gm-school-workon" data-bucket={card.bucket}>
      <h3>{st('school.work_on')}</h3>
      <p>{st('school.work_on.evidence', { games: card.games, decisions: card.decisions, type: card.decisionType.replace(/_/g, ' '), chosen: counts(card.chosen), favoured: counts(card.modelFavoured) })}</p>
      <p>{st('school.work_on.cost', { pts: (card.costPerGame * 100).toFixed(1) })}</p>
      {card.lesson && <button type="button" onClick={() => onOpenLesson?.(card.lesson!)}>{st('school.work_on.lesson', { lesson: card.lesson })}</button>}
      {card.drill && <p>{st('school.work_on.drill', { drill: st(`school.drill.${card.drill}`) })}</p>}
    </section>
  );
}

function Development({ dev, current, onOpenLesson }: { dev: DevelopmentPage; current: WorkOnCard | null; onOpenLesson?: (id: string) => void }) {
  return (
    <div className="gm-school-development">
      <WorkOn card={current} onOpenLesson={onOpenLesson} />
      <ul className="gm-school-patterns">
        {dev.patterns.map((e) => <li key={`${e.card.bucket}-${e.shownAfterGame}`} data-status={e.status}>{e.card.bucket}: {st(`school.improvement.${e.status}`)}</li>)}
      </ul>
      {dev.offers.length > 0 && (
        <section><h3>{st('school.offers')}</h3>
          <ul>{dev.offers.map((o) => <li key={o.duty}>{st('school.offer', { duty: o.duty, lessons: o.lessons.join(', ') })}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

export interface SchoolScreenProps {
  tab: SchoolTab;
  data: SchoolData;
  onTab: (tab: SchoolTab) => void;
  onOpenLesson?: (lessonId: string) => void;
  /** Answers the kneel-down card (N5.3.3); the host grades and records it. */
  onKneel?: (a: KneelAnswer) => void;
  /** Makes the call-speed rep's call (N5.3.1); the host grades and records it. */
  onCall?: (a: CallAnswer) => void;
}

export function SchoolScreen({ tab, data, onTab, onOpenLesson, onKneel, onCall }: SchoolScreenProps) {
  return (
    <div className="gm-school">
      <div role="tablist" aria-label={st('school.tabs')}>
        {SCHOOL_TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={t === tab} onClick={() => onTab(t)}>{st(`school.tab.${t}`)}</button>)}
      </div>
      <p className="gm-school-progress">{st('school.progress', { passed: data.map.passed, total: data.map.total, mastered: data.map.mastered })}</p>
      {tab === 'lessons' && data.map.courses.map((c) => <Course key={c.id} course={c} onOpenLesson={onOpenLesson} />)}
      {tab === 'drills' && <Drills d={data.drills} kneel={data.kneel} onKneel={onKneel} call={data.call} onCall={onCall} />}
      {tab === 'development' && <Development dev={data.development} current={data.current} onOpenLesson={onOpenLesson} />}
      <p className="gm-school-note">{st('school.no_benefit')}</p>
    </div>
  );
}
