// The offseason signing list (item 7; C8 free agency, L5.2.1 roster field, M5.1.1 target list). Before the
// world's moves step runs, the user orders the free agents he wants. With final say on the roster his list is
// the club's (the first one who fits the hard cap signs); without it his list is a voice the holder weighs. No
// ask, price or value of the staff's is shown: the world keeps none yet (OD-05). Everything is a button.
import { useState } from 'react';
import { v } from '../../tokens/index.ts';
import { ft, type SigningIntent, type SigningLineUi, type SigningsUi } from './view.ts';

export interface SigningListScreenProps {
  view: SigningsUi | null;
  readOnly: boolean;
  onIntent(intent: SigningIntent): void;
}

const box = { border: `1px solid ${v('line.default')}`, background: v('surface.panel'), padding: '8px', margin: '8px 0' };

/** A pending free agent: his club may still keep him when the pass runs (C8.1.1). */
function Pending({ line }: { line: SigningLineUi }) {
  return line.pendingFrom ? <span className="gm-line" data-pending={line.personId}> {ft('fa.list.pending', { club: line.pendingFrom })}</span> : null;
}

function ListRow({ line, at, size, readOnly, onIntent }: { line: SigningLineUi; at: number; size: number; readOnly: boolean; onIntent(i: SigningIntent): void }) {
  const move = (to: number | null) => onIntent({ kind: 'list', personId: line.personId, at: to });
  return (
    <tr data-listed={line.personId}>
      <td>{at + 1}</td><td>{line.position} {line.name}<Pending line={line} /></td><td>{line.age}</td>
      <td>
        {!readOnly && at > 0 ? <><button type="button" data-list-up={line.personId} onClick={() => move(at - 1)}>{ft('fa.list.up', { name: line.name })}</button>{' '}</> : null}
        {!readOnly && at < size - 1 ? <><button type="button" data-list-down={line.personId} onClick={() => move(at + 1)}>{ft('fa.list.down', { name: line.name })}</button>{' '}</> : null}
        {!readOnly ? <button type="button" data-list-off={line.personId} onClick={() => move(null)}>{ft('fa.list.off', { name: line.name })}</button> : null}
      </td>
    </tr>
  );
}

export function SigningListScreen({ view, readOnly, onIntent }: SigningListScreenProps) {
  const [position, setPosition] = useState('');
  if (!view) return <p className="gm-line">{ft('fa.none')}</p>;
  const delegated = view.authority === 'delegated';
  const frozen = readOnly || delegated;
  const positions = [...new Set(view.market.map((m) => m.position))].filter((p) => !!p).sort();
  const market = view.market.filter((m) => m.listed === null && (!position || m.position === position));
  return (
    <div className="fa-screen" data-signings={view.season} data-authority={view.authority}>
      <div style={box} role="status">
        <p><strong>{ft('fa.list.title', { season: view.season })}</strong></p>
        <p data-authority-line="true">{ft(`fa.list.${view.authority}`)}</p>
      </div>
      {readOnly ? <p className="gm-line">{ft('fa.readOnly')}</p> : null}
      <h3>{ft('fa.list.mine')}</h3>
      {view.list.length ? (
        <table className="gm-table" aria-label={ft('fa.list.mine')} data-list="signings">
          <thead><tr><th scope="col">#</th><th scope="col">{ft('fa.list.player')}</th><th scope="col">{ft('fa.list.age')}</th><th scope="col" /></tr></thead>
          <tbody>{view.list.map((l, i) => <ListRow key={l.personId} line={l} at={i} size={view.list.length} readOnly={frozen} onIntent={onIntent} />)}</tbody>
        </table>
      ) : <p className="gm-line">{ft('fa.list.empty')}</p>}
      <h3>{ft('fa.list.market', { count: view.market.length })}</h3>
      <label>{ft('fa.list.position')}{' '}
        <select value={position} onChange={(e) => setPosition(e.target.value)} data-filter="position">
          <option value="">{ft('fa.list.all')}</option>
          {positions.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <table className="gm-table" aria-label={ft('fa.list.market', { count: view.market.length })} data-market="signings">
        <thead><tr><th scope="col">{ft('fa.list.player')}</th><th scope="col">{ft('fa.list.age')}</th><th scope="col" /></tr></thead>
        <tbody>{market.map((m) => (
          <tr key={m.personId} data-free-agent={m.personId}>
            <td>{m.position} {m.name}<Pending line={m} /></td><td>{m.age}</td>
            <td>{!frozen ? <button type="button" data-list-add={m.personId} onClick={() => onIntent({ kind: 'list', personId: m.personId, at: view.list.length })}>{ft('fa.list.add', { name: m.name })}</button> : null}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
