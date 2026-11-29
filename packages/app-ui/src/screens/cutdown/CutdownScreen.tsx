// Cutdown screen (registry id team.cutdown; M6.4 the cut, M6 "Who decides", L5.2.1 power, M3.6.2 voice).
// Holds no football logic: the roster, the limit, who decides and how the last cut went all arrive in the read
// model, and every order is an intent the host turns into a cutdown desk command. Grades are the staff's
// observed bands (MA-48); a player nobody watched shows no grade. Every action is a button (Q1.5.2).
import { v } from '../../tokens/index.ts';
import { authorityText, countText, ct, STRENGTHS, type CutdownIntent, type CutdownUi, type UiCutLine, type UiStrength } from './view.ts';

export interface CutdownScreenProps {
  view: CutdownUi | null;
  strength: UiStrength;
  readOnly: boolean;
  onStrength(s: UiStrength): void;
  onIntent(intent: CutdownIntent): void;
}

const box = { border: `1px solid ${v('line.default')}`, background: v('surface.panel'), padding: '8px', margin: '8px 0' };

function gradeText(l: UiCutLine): string {
  return l.grade.state === 'graded' ? ct('cd.grade', { mean: l.grade.mean, low: l.grade.low, high: l.grade.high, looks: l.grade.looks }) : ct('cd.unwatched');
}

function requestText(l: UiCutLine, advise: boolean): string {
  if (!l.request) return ct('cd.request.none');
  const strength = advise ? ct(`cd.strength.${l.request.strength}`) : '';
  return advise ? ct(`cd.request.${l.request.ask}`, { strength }) : ct(`cd.request.${l.request.ask}Order`);
}

function lastText(l: UiCutLine): string {
  if (!l.last) return ct('cd.last.none');
  return `${ct(l.last.granted ? 'cd.last.granted' : 'cd.last.refused')}: ${ct(`cd.reason.${l.last.reason}`)}`;
}

export function CutdownScreen({ view, strength, readOnly, onStrength, onIntent }: CutdownScreenProps) {
  if (!view) return <section aria-label={ct('cd.title')}><p role="status">{ct('cd.none')}</p></section>;
  const advise = view.authority === 'advise';
  const locked = readOnly || view.delegated;
  const pushFor = advise ? strength : 'mention';
  return (
    <section aria-label={ct('cd.title')} data-cutdown={view.teamId}>
      <div style={{ ...box, borderLeft: `6px solid ${v(advise ? 'line.default' : 'accent.default')}` }}>
        <p data-authority={view.authority}>{authorityText(view)}</p>
        <p data-to-cut={view.toCut}>{countText(view)}</p>
        <p className="gm-line">{ct('cd.runs')}</p>
        {advise && view.insists > 0 ? <p role="note">{ct('cd.insists', { n: view.insists })}</p> : null}
        {view.mayDelegate && !readOnly ? (
          <button type="button" data-delegate={view.delegated ? 'off' : 'on'} onClick={() => onIntent({ kind: 'delegate', on: !view.delegated })}>
            {ct(view.delegated ? 'cd.delegate.off' : 'cd.delegate.on')}
          </button>
        ) : null}
      </div>
      {advise && !locked ? (
        <fieldset style={box}>
          <legend>{ct('cd.strengthPick')}</legend>
          {STRENGTHS.map((s) => (
            <button key={s} type="button" aria-pressed={s === strength} data-strength={s} onClick={() => onStrength(s)}>{ct(`cd.strength.${s}`)}</button>
          ))}
        </fieldset>
      ) : null}
      {view.lastSeason !== null ? <p className="gm-line">{ct('cd.lastSeason', { season: view.lastSeason })}</p> : null}
      <table>
        <thead>
          <tr><th scope="col">{ct('cd.col.player')}</th><th scope="col">{ct('cd.col.age')}</th><th scope="col">{ct('cd.col.grade')}</th><th scope="col">{ct('cd.col.request')}</th><th scope="col">{ct('cd.col.last')}</th><th scope="col" /></tr>
        </thead>
        <tbody>
          {view.lines.map((l) => (
            <tr key={l.personId} data-person={l.personId} data-request={l.request?.ask}>
              <th scope="row">{`${l.position} ${l.name}`}</th>
              <td>{l.age ?? ct('cd.ageUnknown')}</td>
              <td data-grade={l.grade.state}>{gradeText(l)}</td>
              <td>{requestText(l, advise)}</td>
              <td>{lastText(l)}</td>
              <td>
                {locked ? null : (
                  <>
                    {l.request?.ask !== 'keep' ? <button type="button" data-order="keep" onClick={() => onIntent({ kind: 'request', personId: l.personId, ask: 'keep', strength: pushFor })}>{ct('cd.order.keep', { name: l.name })}</button> : null}
                    {l.request?.ask !== 'release' ? <button type="button" data-order="release" onClick={() => onIntent({ kind: 'request', personId: l.personId, ask: 'release', strength: pushFor })}>{ct('cd.order.release', { name: l.name })}</button> : null}
                    {l.request ? <button type="button" data-order="withdraw" onClick={() => onIntent({ kind: 'withdraw', personId: l.personId })}>{ct('cd.order.withdraw', { name: l.name })}</button> : null}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!locked && view.lines.some((l) => l.request) ? <button type="button" data-order="clear" onClick={() => onIntent({ kind: 'clear' })}>{ct('cd.clear')}</button> : null}
    </section>
  );
}
