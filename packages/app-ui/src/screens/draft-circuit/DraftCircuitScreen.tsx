// The draft circuit (gap audit 2026-11-29 item 4; M4.3.3, F-draft-circuit-0001..0005). In the spring a pro
// assistant works the college pro days, runs private workouts, sits in on the club's facility visits and hands
// in his grades. This screen books his days, picks the interview lines for the next visit and takes his grades.
// What it shows is what the club saw: measured forties, the staff's grade text, interview notes in words and
// mental-attribute grade text (MA-48, X1: never a true value, never a character number). Everything is a button.
import { useState } from 'react';
import { v } from '../../tokens/index.ts';
import { dt, type CircuitIntent, type CircuitProspectUi, type CircuitUi } from './view.ts';

export interface DraftCircuitScreenProps {
  host: { view(): CircuitUi | null; dispatch(intent: CircuitIntent): string };
}

const box = { border: `1px solid ${v('line.default')}`, background: v('surface.panel'), padding: '8px', margin: '8px 0' };

function GradeInput({ p, view, send }: { p: CircuitProspectUi; view: CircuitUi; send(i: CircuitIntent): void }) {
  const [value, setValue] = useState(p.myGrade === null ? '' : p.myGrade.toFixed(1));
  if (!p.watchedByMe) return null;
  const label = dt('dc.p.gradeFor', { name: p.name });
  return (
    <>
      <input type="number" aria-label={label} data-grade-input={p.personId} min={view.scale.min} max={view.scale.max} step={view.scale.step} value={value} onChange={(e) => setValue(e.target.value)} style={{ width: '4em' }} />{' '}
      <button type="button" data-grade-hand={p.personId} onClick={() => send({ kind: 'grade', personId: p.personId, value: Number(value) })}>{dt('dc.p.hand')}</button>
      {p.myGrade !== null ? <>{' '}<button type="button" data-grade-withdraw={p.personId} onClick={() => send({ kind: 'grade', personId: p.personId, value: null })}>{dt('dc.p.withdraw')}</button></> : null}
    </>
  );
}

function ProspectRow({ p, view, lines, send }: { p: CircuitProspectUi; view: CircuitUi; lines: readonly string[]; send(i: CircuitIntent): void }) {
  const visitsLeft = view.visitsUsed < view.visitsMax || p.visited || p.local;
  return (
    <>
      <tr data-prospect={p.personId}>
        <td>{p.position} {p.name}</td>
        <td>{p.school ?? ''}{p.local ? <span data-local={p.personId}> {dt('dc.p.local')}</span> : null}</td>
        <td data-forty={p.personId}>{p.fortyS === null ? '' : p.fortyS.toFixed(2)}</td>
        <td>{p.staffGrade ?? dt('dc.p.notWatched')}</td>
        <td><GradeInput p={p} view={view} send={send} /></td>
        <td>
          {view.nextWorkoutDay !== null ? <button type="button" data-workout={p.personId} onClick={() => send({ kind: 'workout', personId: p.personId, daysOut: view.nextWorkoutDay! })}>{dt('dc.p.workout', { name: p.name, day: view.nextWorkoutDay })}</button> : null}{' '}
          {view.nextVisitDay !== null && visitsLeft ? <button type="button" data-visit={p.personId} onClick={() => send({ kind: 'visit', personId: p.personId, daysOut: view.nextVisitDay!, lines })}>{dt('dc.p.visit', { name: p.name, day: view.nextVisitDay })}</button> : null}
        </td>
      </tr>
      {p.notes.length > 0 || p.mental.length > 0 ? (
        <tr data-visit-notes={p.personId}>
          <td colSpan={6}>
            <strong>{dt('dc.p.notes')}</strong>
            <ul>{p.notes.map((n, i) => <li key={i}>{n}</li>)}{p.mental.map((m) => <li key={m.attribute} data-mental={m.attribute}>{m.attribute.replace(/_/g, ' ')}: {m.text}</li>)}</ul>
          </td>
        </tr>
      ) : null}
    </>
  );
}

export function DraftCircuitScreen({ host }: DraftCircuitScreenProps) {
  const [, setTick] = useState(0);
  const [result, setResult] = useState<string | null>(null);
  const [onlyMine, setOnlyMine] = useState(true);
  const view = host.view();
  const [lines, setLines] = useState<readonly string[]>(view?.defaultLines ?? []);
  if (!view) return <p className="gm-line">{dt('dc.none')}</p>;
  const send = (i: CircuitIntent) => { setResult(host.dispatch(i)); setTick((t) => t + 1); };
  const toggle = (l: string) => setLines((cur) => (cur.includes(l) ? cur.filter((x) => x !== l) : cur.length < view.linesPerInterview ? [...cur, l] : cur));
  const shown = view.prospects.filter((p) => !onlyMine || p.mine);
  return (
    <div className="dc-screen" data-circuit={view.season}>
      <div style={box} role="status">
        <p><strong>{dt('dc.title', { season: view.season })}</strong></p>
        <p>{dt('dc.window', { first: view.window.proDayFirst, last: view.window.proDayLast, deadline: view.window.visitDeadline })}</p>
        <p data-visits-used={view.visitsUsed}>{dt('dc.visits', { used: view.visitsUsed, max: view.visitsMax })}</p>
        <p>{view.busyDays.length ? dt('dc.busy', { days: view.busyDays.join(', ') }) : dt('dc.busy.none')}</p>
        {result ? <p data-result={result} aria-live="polite">{dt(`dc.result.${result}`)}</p> : null}
      </div>
      <h3>{dt('dc.proDays')}</h3>
      <table className="gm-table" aria-label={dt('dc.proDays')} data-pro-days="true">
        <thead><tr><th scope="col">{dt('dc.pd.school')}</th><th scope="col">{dt('dc.pd.day')}</th><th scope="col">{dt('dc.pd.mine')}</th><th scope="col">{dt('dc.pd.staff')}</th><th scope="col" /></tr></thead>
        <tbody>{view.proDays.map((d) => {
          const booked = view.busyDays.includes(d.daysOut);
          return (
            <tr key={d.id} data-pro-day={d.id}>
              <td>{d.school}</td><td>{d.daysOut}</td><td>{d.mine}</td><td>{d.attendedBy.length}</td>
              <td>{booked ? dt('dc.pd.booked') : d.mine > 0 ? <button type="button" data-go-pro-day={d.id} onClick={() => send({ kind: 'pro_day', proDayId: d.id })}>{dt('dc.pd.go', { school: d.school })}</button> : null}</td>
            </tr>
          );
        })}</tbody>
      </table>
      <fieldset data-lines="true">
        <legend>{dt('dc.lines', { n: view.linesPerInterview })}</legend>
        {view.lines.map((l) => (
          <label key={l} style={{ display: 'block' }}>
            <input type="checkbox" data-line={l} checked={lines.includes(l)} onChange={() => toggle(l)} /> {dt(`dc.line.${l}`)}
          </label>
        ))}
      </fieldset>
      <h3>{dt('dc.prospects')}</h3>
      <label>{dt('dc.p.filter')}{' '}
        <select value={onlyMine ? 'mine' : 'all'} onChange={(e) => setOnlyMine(e.target.value === 'mine')} data-filter="groups">
          <option value="mine">{dt('dc.p.filter.mine')}</option>
          <option value="all">{dt('dc.p.filter.all')}</option>
        </select>
      </label>
      <table className="gm-table" aria-label={dt('dc.prospects')} data-prospects="true">
        <thead><tr><th scope="col">{dt('dc.p.player')}</th><th scope="col">{dt('dc.p.school')}</th><th scope="col">{dt('dc.p.forty')}</th><th scope="col">{dt('dc.p.grade')}</th><th scope="col">{dt('dc.p.mine')}</th><th scope="col" /></tr></thead>
        <tbody>{shown.map((p) => <ProspectRow key={p.personId} p={p} view={view} lines={lines} send={send} />)}</tbody>
      </table>
    </div>
  );
}
