// Cut-ups (N1.2.2): the club's reels and the standard templates, with the uncharted count and the long
// reel warning. Building and sending go through film commands.
import { useState } from 'react';
import { v } from '../../tokens/index.ts';
import type { FilmScreenSource } from './types.ts';

export interface CutUpsScreenProps { readonly source: FilmScreenSource; readonly onWatch?: (playIds: readonly string[]) => void }

export function CutUpsScreen({ source, onWatch }: CutUpsScreenProps) {
  const [, bump] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const data = source.cutups();
  const [built, setBuilt] = useState<string | null>(null);
  const send = (id: string, kind: 'room' | 'player' | 'staff', to: string) => {
    try { source.send('FilmSendCutUp', { id, kind, to }); setError(null); bump((n) => n + 1); } catch (e) { setError((e as Error).message); }
  };
  const build = (id: string, title: string) => {
    try { const n = source.reel!(id); setBuilt(`${title}: ${n} plays`); setError(null); bump((k) => k + 1); } catch (e) { setError((e as Error).message); }
  };
  return (
    <section aria-label="Cut-ups" style={{ color: v('text.ink') }}>
      <h2>Cut-ups</h2>
      {error && <p role="alert" style={{ color: v('state.bad') }}>{error}</p>}
      {built && <p role="status" data-reel-built>Built {built}.</p>}
      {data.cutups.length === 0 && <p data-film-empty>No reels yet. Build one from the standard reels below, or save plays from Film tagging.</p>}
      <table>
        <thead><tr><th>Reel</th><th>Plays</th><th>Uncharted</th><th>Sent to</th><th /></tr></thead>
        <tbody>
          {data.cutups.map((c) => (
            <tr key={c.id}>
              <td>{c.title}</td>
              <td>{c.playIds.length}{c.overAttention ? ' (long: attention falls off)' : ''}</td>
              <td>{c.unchartedPlays ? `${c.unchartedPlays} still uncharted` : 'all charted'}</td>
              <td>{c.audience.kind === 'none' ? 'nobody yet' : `${c.audience.kind} ${c.audience.id ?? ''}`}</td>
              <td>
                <button onClick={() => onWatch?.(c.playIds)} disabled={!c.playIds.length}>Watch</button>
                <button onClick={() => send(c.id, 'room', 'meeting')}>Send to meeting</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Standard reels</h3>
      <ul>{data.templates.map((t) => (
        <li key={t.id}>{t.title}{source.reel && <> <button data-build-reel={t.id} onClick={() => build(t.id, t.title)}>Build from our film</button></>}</li>
      ))}</ul>
    </section>
  );
}
