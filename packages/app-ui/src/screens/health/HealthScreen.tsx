// Health and availability screen (H5.1.2, H5.3.1, H5.6.2). The trainer's daily report filtered for the user's rung,
// and the coach's pressure on a case. Holds no medical logic: states, limits, ranges and what may be asked arrive
// in the model; every button is an intent the host turns into a world change. Native buttons, so all of it works by
// keyboard (Q1.5.2).
import type { ReactNode } from 'react';
import { v } from '../../tokens/index.ts';
import { ht, injuryLabel, type HealthUiIntent, type UiHealth, type UiHealthRow, type UiSurgeryAsk } from './view.ts';

export interface HealthScreenProps {
  readonly view: UiHealth | null;
  readonly readOnly: boolean;
  readonly refusal?: string | null;
  onIntent(intent: HealthUiIntent): void;
}

function limitsText(r: UiHealthRow): string {
  if (!r.limits) return ht('health.limits.none');
  const parts: string[] = [];
  if (r.limits.snapCap !== null) parts.push(ht('health.limits.snap', { pct: Math.round(r.limits.snapCap * 100) }));
  if (r.limits.noContactPractice) parts.push(ht('health.limits.noContact'));
  return parts.length ? parts.join(', ') : ht('health.limits.none');
}

function rangeText(r: UiHealthRow, ranges: boolean): string {
  if (r.protocolStep !== null) return ht('health.protocol', { step: r.protocolStep });
  if (!ranges) return '';
  return r.rangeDays ? ht('health.range', { low: r.rangeDays[0], high: r.rangeDays[1] }) : ht('health.range.none');
}

function lastLine(view: UiHealth): ReactNode {
  const l = view.last;
  if (!l) return null;
  const name = view.rows.find((r) => r.caseId === l.caseId)?.name ?? `#${l.personId}`;
  return (
    <p data-health-last role="status">
      {ht(`health.last.${l.kind}.${l.effective ? 'yes' : 'no'}`, { name })}
      {l.answer ? ` ${ht(`health.answer.${l.answer}`)}` : ''}
    </p>
  );
}

const ASKS: readonly { readonly ask: UiSurgeryAsk; readonly id: string }[] = [{ ask: 'surgery', id: 'surgery' }, { ask: 'play', id: 'play' }, { ask: null, id: 'his_call' }];

function surgeryCell(r: UiHealthRow, readOnly: boolean, onIntent: (i: HealthUiIntent) => void): ReactNode {
  const s = r.surgery;
  if (!s) return null;
  return (
    <div data-surgery={r.caseId}>
      <div>{ht('health.surgery.options', { days: s.operativeReturnInDays, pct: Math.round(s.worsenPerGame * 100) })}{s.factId === null ? ` ${ht('health.surgery.unsourced')}` : ''}</div>
      {s.surgeryDay !== null ? <div data-surgery-done>{ht('health.surgery.done')}</div>
        : s.decided === 'play' ? <div data-surgery-playing>{ht('health.surgery.playing')}</div> : null}
      {s.canAsk ? ASKS.map((a) => (
        <button key={a.id} type="button" data-surgery-ask={a.id} disabled={readOnly} onClick={() => onIntent({ kind: 'surgery', caseId: r.caseId, ask: a.ask })}>{ht(`health.surgery.ask.${a.id}`)}</button>
      )) : s.surgeryDay === null ? <div>{ht('health.surgery.not_yours')}</div> : null}
    </div>
  );
}

function lastSurgeryLine(view: UiHealth): ReactNode {
  const l = view.lastSurgery;
  if (!l) return null;
  const name = view.rows.find((r) => r.caseId === l.caseId)?.name ?? `#${l.personId}`;
  return <p data-health-last-surgery role="status">{ht(l.surgery ? 'health.surgery.chose_surgery' : 'health.surgery.chose_play', { name })}</p>;
}

export function HealthScreen({ view, readOnly, refusal, onIntent }: HealthScreenProps): ReactNode {
  if (!view) return <section aria-label={ht('health.title')}><h2>{ht('health.title')}</h2><p>{ht('health.empty')}</p></section>;
  return (
    <section aria-label={ht('health.title')} data-health-viewer={view.viewer}>
      <h2>{ht('health.title')}</h2>
      <p data-health-scope>{ht(`health.scope.${view.scope}`)}</p>
      {!view.ranges ? <p>{ht('health.noRanges')}</p> : null}
      {refusal ? <p role="alert" data-health-refusal>{ht('health.refused', { reason: refusal })}</p> : null}
      {lastLine(view)}
      {lastSurgeryLine(view)}
      {view.rows.length === 0 ? <p data-health-empty>{ht('health.empty')}</p> : (
        <table data-health-report style={{ borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr>
            {['player', 'pos', 'injury', 'state', 'practice', 'range', 'limits', 'act'].map((c) => <th key={c} align="left">{ht(`health.col.${c}`)}</th>)}
          </tr></thead>
          <tbody>{view.rows.map((r) => (
            <tr key={r.caseId} data-case={r.caseId} style={{ borderTop: `1px solid ${v('line.default')}` }}>
              <td><button type="button" data-open-player={r.personId} onClick={() => onIntent({ kind: 'open_player', personId: r.personId })}>{r.name}</button></td>
              <td>{r.position}</td>
              <td>{injuryLabel(r.typeId)}</td>
              <td data-state={r.state}>{ht(`health.state.${r.state}`)}</td>
              <td>{ht(`health.practice.${r.practice}`)}</td>
              <td>{rangeText(r, view.ranges)}</td>
              <td>{limitsText(r)}</td>
              <td>
                {r.kinds.map((k) => (
                  <button key={k} type="button" data-press={k} disabled={readOnly} onClick={() => onIntent({ kind: 'press', caseId: r.caseId, pressure: k })}>{ht(`health.ask.${k}`)}</button>
                ))}
                {r.pressed > 0 ? <div data-pressed>{ht('health.pressed', { n: r.pressed })}</div> : null}
                {surgeryCell(r, readOnly, onIntent)}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="gm-line">{ht('health.note')}</p>
    </section>
  );
}
