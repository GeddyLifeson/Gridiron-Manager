// The user's interview screens (career/interviews; S6.4.1, E2.4.3, O4, O7). Draws read-model data only.
// coach.interview: he answers the panel's view questions (no right answer) and does the graded work in the
// job's own tools. people.hiring: he reads each candidate's record, referees, answers and graded work, marks
// each answer for how it sits with him, and offers, passes or delegates. No fit score, belief or craft is shown.
import { useState } from 'react';
import type { interviewRoom } from '@gm/app-services';
import { v } from '../../tokens/index.ts';
import { it } from './text.ts';

type SitView = interviewRoom.SitView;
type SitAction = interviewRoom.SitAction;
type HireView = interviewRoom.HireView;
type HireAction = interviewRoom.HireAction;
type UiTask = interviewRoom.UiTask;

const box = { border: `1px solid ${v('line.default')}`, background: v('surface.panel'), padding: '8px', margin: '8px 0' };

export interface SitSource {
  view(): SitView | null;
  act(a: SitAction): void;
  /** Take or turn down an offered job (shown once offered). */
  answerOffer?(accept: boolean): void;
  /** A job tool hands back a finished graded session for one interview task (items right or wrong). */
  recordTask?(taskId: string, items: readonly { readonly correct: boolean }[]): void;
  /** The in-room sheet for a task (clock situations, protection and coverage board work), or null when the task opens a job tool. */
  work?(taskId: string): interviewRoom.WorkSheet | null;
  /** Hand in his answers to an in-room sheet, in item order (null = left blank). */
  handIn?(taskId: string, answers: readonly (boolean | null)[]): void;
  /** Head chair interview: name the coaches he would bring, in chair order. */
  nameStaff?(personIds: readonly number[]): void;
}

/**
 * The staff plan form (E2.4.3): one pick per chair, highest chair first. Names fill chairs in order, so a
 * chair left empty ends the list; a name picked for one chair leaves the others.
 */
function StaffPlan({ plan, onName }: { plan: interviewRoom.StaffPlanView; onName?: (ids: readonly number[]) => void }) {
  const ids = plan.chairs.map((c) => c.namedId);
  const pick = (i: number, value: string): void => {
    const next = [...ids];
    const id = value === '' ? null : Number(value);
    for (let k = 0; k < next.length; k++) if (id !== null && next[k] === id) next[k] = null;
    next[i] = id;
    const out: number[] = [];
    for (const x of next) { if (x === null) break; out.push(x); }
    onName?.(out);
  };
  return (
    <div data-staff-plan style={box}>
      <h3>{it('iv.staff')}</h3>
      <p className="gm-line">{it('iv.staff.note')}</p>
      {plan.chairs.length === 0 ? <p>{it('iv.staff.noChairs')}</p> : (
        <ol>{plan.chairs.map((c, i) => (
          <li key={c.seatId} data-chair={c.seatId}>
            {c.title}:{' '}
            {plan.editable && onName ? (
              <select value={c.namedId === null ? '' : String(c.namedId)} onChange={(e) => pick(i, e.target.value)} disabled={i > 0 && ids[i - 1] === null}>
                <option value="">{it('iv.staff.none')}</option>
                {plan.choices.map((p) => <option key={p.personId} value={String(p.personId)}>{it('iv.staff.choice', { name: p.name, where: p.where || it('iv.staff.free'), tie: p.tie })}</option>)}
              </select>
            ) : (c.named ?? it('iv.staff.none'))}
          </li>
        ))}</ol>
      )}
      {plan.editable && plan.choices.length === 0 ? <p>{it('iv.staff.noChoices')}</p> : null}
    </div>
  );
}
export interface HireSource {
  /** The chair picked, else the first still open. */
  view(seatId?: number): HireView | null;
  act(a: HireAction, seatId?: number): void;
  /** Every chair he is hiring for, highest first; the screen shows a picker when there is more than one. */
  chairs?(): readonly interviewRoom.HiringChair[];
}

function mmss(s: number): string { return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

/** A board spot from yards to the goal (both levels play a 100-yard field). */
function spotText(yardsToGoal: number): string {
  if (yardsToGoal === 50) return it('iv.spot.mid');
  return yardsToGoal > 50 ? it('iv.spot.own', { yd: 100 - yardsToGoal }) : it('iv.spot.their', { yd: yardsToGoal });
}

/** One item's line on the sheet, by kind. */
function itemText(x: interviewRoom.WorkItem): string {
  switch (x.kind) {
    case 'kneel': return it('iv.sheet.kneel.item', { clock: mmss(x.clockS), down: it(`iv.down.${x.down}`), timeouts: x.opponentTimeouts });
    case 'protection': return it('iv.sheet.protection.item', { blockers: x.blockers, rushers: x.rushers });
    case 'shell': return it('iv.sheet.shell.item', { coverage: it(`iv.coverage.${x.coverage}`), shell: it(`iv.shell.${x.shell}`) });
    case 'fourth': return it('iv.sheet.fourth.item', { distance: x.distance === x.yardsToGoal ? it('iv.goal') : x.distance, spot: spotText(x.yardsToGoal) });
    case 'personnel': return it('iv.sheet.personnel.item', { backs: x.backs, tightEnds: x.tightEnds, receivers: 5 - x.backs - x.tightEnds, code: x.code });
    case 'fit': return it('iv.sheet.fit.item', { technique: x.technique, gap: x.gap });
    case 'install': return it('iv.sheet.install.item', { first: it(`iv.install.${x.first}`), then: it(`iv.install.${x.then}`) });
    case 'tendency': return it('iv.sheet.tendency.item', { situation: it(`iv.situation.${x.situation}`), runs: x.runs, passes: x.passes, pct: x.overPct });
    case 'program': return it('iv.sheet.program.item', { what: it(`iv.program.${x.rule}`), n: x.proposed });
    case 'roster': return it(`iv.roster.${x.rule}`, { n: x.count, linemen: x.linemen ?? 0 });
    case 'draft': return it('iv.sheet.draft.item', { years: x.yearsFromHighSchool });
  }
}

/** An in-room sheet: each item answered yes or no, handed in once (the first try stands). */
function Sheet({ sheet, onHandIn }: { sheet: interviewRoom.WorkSheet; onHandIn: (answers: readonly (boolean | null)[]) => void }) {
  const [answers, setAnswers] = useState<readonly (boolean | null)[]>(() => sheet.items.map(() => null));
  const set = (i: number, x: boolean): void => setAnswers(answers.map((a, j) => (j === i ? x : a)));
  const kinds = [...new Set(sheet.items.map((x) => x.kind))];
  return (
    <div data-sheet={sheet.taskId} style={box}>
      {kinds.map((k) => <p key={k} className="gm-line">{it(`iv.sheet.${k}.note`)}</p>)}
      <ol>
        {sheet.items.map((x, i) => (
          <li key={x.id} data-item={x.id}>
            {itemText(x)}{' '}
            <label><input type="radio" name={x.id} checked={answers[i] === true} onChange={() => set(i, true)} /> {it('iv.sheet.yes')}</label>{' '}
            <label><input type="radio" name={x.id} checked={answers[i] === false} onChange={() => set(i, false)} /> {it('iv.sheet.no')}</label>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => onHandIn(answers)}>{it('iv.sheet.hand_in')}</button>
    </div>
  );
}

function Tasks({ tasks, onOpen, readOnly, source }: { tasks: readonly UiTask[]; onOpen?: (tool: string, taskId: string) => void; readOnly: boolean; source?: SitSource }) {
  return (
    <ul>
      {tasks.map((t) => {
        const sheet = !readOnly && t.grade === null ? source?.work?.(t.id) ?? null : null;
        return (
          <li key={t.id} data-task={t.id} data-tool={t.tool}>
            {t.text}{' · '}
            {t.grade === null ? it('iv.task.todo') : it('iv.task.done', { grade: it(`grade.${t.grade}`) })}
            {sheet && source?.handIn ? <Sheet sheet={sheet} onHandIn={(a) => source.handIn!(t.id, a)} />
              : !readOnly && onOpen && t.grade === null ? <>{' '}<button type="button" onClick={() => onOpen(t.tool, t.id)}>{it('iv.task.open')}</button></> : null}
          </li>
        );
      })}
    </ul>
  );
}

export interface InterviewScreenProps { source: SitSource; readOnly?: boolean; onOpenTool?(tool: string, taskId: string): void }

export function InterviewScreen({ source, readOnly = false, onOpenTool }: InterviewScreenProps) {
  const view = source.view();
  if (!view) return <section data-screen="coach.interview" data-stage="none"><p className="gm-line">{it('iv.none')}</p></section>;
  const open = view.stage === 'open' && !readOnly;
  return (
    <section data-screen="coach.interview" data-stage={view.stage}>
      <h2>{it('iv.title', { title: view.opening.title, team: view.opening.team })}</h2>
      <p className="gm-line">{it('iv.date', { date: view.opening.date })} · {it(`iv.stage.${view.stage}`)}</p>
      <h3>{it('iv.panel')}</h3>
      <ul>{view.panel.map((p) => <li key={p.name}>{p.lead ? it('iv.lead', { name: p.name }) : p.name}</li>)}</ul>
      <h3>{it('iv.views')}</h3>
      <p className="gm-line">{it('iv.views.note')}</p>
      {view.questions.map((q) => (
        <fieldset key={q.id} data-question={q.id} style={box} disabled={!open}>
          <legend>{q.text}</legend>
          {q.options.map((o) => (
            <label key={o.key} style={{ display: 'block' }}>
              <input type="radio" name={q.id} value={o.key} checked={q.chosen === o.key} onChange={() => source.act({ kind: 'answer', questionId: q.id, option: o.key })} /> {o.text}
            </label>
          ))}
          {q.declined ? <p className="gm-line" data-declined>{it('iv.declined')}</p>
            : open ? <button type="button" onClick={() => source.act({ kind: 'decline', questionId: q.id })}>{it('iv.decline')}</button> : null}
        </fieldset>
      ))}
      <h3>{it('iv.work')}</h3>
      <p className="gm-line">{it('iv.work.note')}</p>
      <Tasks tasks={view.tasks} onOpen={onOpenTool} readOnly={!open} source={source} />
      {view.staffPlan ? <StaffPlan plan={view.staffPlan} {...(open && source.nameStaff ? { onName: (ids: readonly number[]) => source.nameStaff!(ids) } : {})} /> : null}
      <p className="gm-line">{it('iv.progress', { done: view.done, total: view.questions.length })}</p>
      {open ? <button type="button" disabled={!view.canSubmit} onClick={() => source.act({ kind: 'submit' })}>{it('iv.submit')}</button> : null}
      {view.stage === 'offered' && !readOnly && source.answerOffer ? (
        <div role="group">
          <button type="button" onClick={() => source.answerOffer!(true)}>{it('iv.accept')}</button>{' '}
          <button type="button" onClick={() => source.answerOffer!(false)}>{it('iv.turn_down')}</button>
        </div>
      ) : null}
    </section>
  );
}

export interface HiringScreenProps { source: HireSource; readOnly?: boolean }

export function HiringScreen({ source, readOnly = false }: HiringScreenProps) {
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const chairs = source.chairs?.() ?? [];
  const seatId = picked !== undefined && chairs.some((c) => c.seatId === picked) ? picked : undefined;
  const view = source.view(seatId);
  if (!view) return null;
  const act = (a: HireAction): void => source.act(a, seatId);
  const open = view.stage === 'reviewing' && !readOnly;
  return (
    <section data-screen="people.hiring" data-stage={view.stage}>
      {chairs.length > 1 ? (
        <nav aria-label={it('hr.chairs')} role="group">
          {chairs.map((c) => (
            <button key={c.seatId} type="button" data-seat={c.seatId} data-status={c.status} aria-pressed={c.seatId === (seatId ?? chairs.find((x) => x.status === 'open')?.seatId)}
              onClick={() => setPicked(c.seatId)}>
              {it('hr.chair', { title: c.title, status: it(`hr.chair.${c.status}`) })}{c.waiting ? ` ${it('hr.chair.waiting')}` : ''}
            </button>
          ))}
        </nav>
      ) : null}
      <h2>{it('hr.title', { title: view.opening.title, team: view.opening.team })}</h2>
      <p className="gm-line">{it(`hr.stage.${view.stage}`, { name: view.delegateTo ?? '' })}</p>
      {open && view.delegateTo !== null ? <button type="button" onClick={() => act({ kind: 'delegate' })}>{it(view.recommend ? 'hr.leave' : 'hr.delegate', { name: view.delegateTo })}</button> : null}
      {view.candidates.length === 0 ? <p>{it('hr.none')}</p> : null}
      {view.candidates.map((c) => (
        <article key={c.personId} data-candidate={c.personId} data-passed={c.passed ? '1' : undefined} style={box}>
          <h3>{c.name}</h3>
          <p className="gm-line">{it('hr.record', { record: c.record })}</p>
          <h4>{it('hr.refs')}</h4>
          {c.referrals.length === 0 ? <p className="gm-line">{it('hr.refs.none')}</p> : (
            <ul>{c.referrals.map((r) => <li key={r.name}>{it('hr.ref', { name: r.name, says: it(`ref.${r.says}`), toYou: it(`tie.${r.toYou}`) })}</li>)}</ul>
          )}
          <h4>{it('hr.answers')}</h4>
          <p className="gm-line">{it('hr.answers.note')}</p>
          <ul>
            {c.answers.map((a) => (
              <li key={a.questionId} data-question={a.questionId} data-mark={a.mark ?? undefined}>
                <em>{a.question}</em><br />{a.said ?? it('hr.said.none')}
                {open && !c.passed ? (
                  <span role="group">{' '}
                    <button type="button" aria-pressed={a.mark === 'with'} onClick={() => act({ kind: 'mark', personId: c.personId, questionId: a.questionId, mark: 'with' })}>{it('hr.with')}</button>{' '}
                    <button type="button" aria-pressed={a.mark === 'against'} onClick={() => act({ kind: 'mark', personId: c.personId, questionId: a.questionId, mark: 'against' })}>{it('hr.against')}</button>{' '}
                    {a.mark !== null ? <button type="button" onClick={() => act({ kind: 'mark', personId: c.personId, questionId: a.questionId, mark: null })}>{it('hr.clear')}</button> : null}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="gm-line">{it('hr.tally', { with: c.withYou, against: c.against })}</p>
          <h4>{it('hr.work')}</h4>
          <Tasks tasks={c.tasks} readOnly />
          {c.passed ? <p className="gm-line">{it('hr.passed')}</p> : c.offered ? <p className="gm-line">{it(view.recommend ? 'hr.recommended' : 'hr.offered')}</p> : open ? (
            <div role="group">
              <button type="button" onClick={() => act({ kind: 'offer', personId: c.personId })}>{it(view.recommend ? 'hr.recommend' : 'hr.offer')}</button>{' '}
              <button type="button" onClick={() => act({ kind: 'pass', personId: c.personId })}>{it('hr.pass')}</button>
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}
