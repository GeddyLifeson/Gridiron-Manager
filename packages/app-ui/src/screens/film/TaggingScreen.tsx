// Film tagging (N1.2.1, N1.2.3, O7.3.1): the play list under a filter, with tags, notes and the user's
// own chart of opponent fields. Fixed cause tags keep every grader on the same words.
import { useState } from 'react';
import { v } from '../../tokens/index.ts';
import type { FilmScreenSource } from './types.ts';

export const CAUSE_TAGS = ['physical', 'technique', 'mental', 'communication', 'alignment', 'effort', 'scheme', 'freelance', 'adjustment'] as const;

export interface TaggingScreenProps {
  readonly source: FilmScreenSource; readonly filter?: string; readonly onOpen?: (playId: string) => void;
  /** Sets the play filter (a FilmFilter as JSON); the route keeps it in the view options. */
  readonly onFilter?: (filterJson: string) => void;
  /** Opens a list of plays in the viewer. */
  readonly onWatch?: (playIds: readonly string[]) => void;
}

/** The game a filter names, when it names exactly one. */
function gameOf(filter: string): number | null {
  try { const f = JSON.parse(filter) as { gameIds?: number[] }; return f.gameIds?.length === 1 ? f.gameIds[0]! : null; } catch { return null; }
}

export function TaggingScreen({ source, filter = '{}', onOpen, onFilter, onWatch }: TaggingScreenProps) {
  const [, bump] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [tag, setTag] = useState('');
  const list = source.list(filter);
  const games = source.games?.() ?? [];
  const game = gameOf(filter);
  const act = (type: string, payload: unknown) => { try { source.send(type, payload); setError(null); bump((n) => n + 1); } catch (e) { setError((e as Error).message); } };
  const tagFilter = (() => { try { return ((JSON.parse(filter) as { tags?: string[] }).tags ?? [])[0] ?? null; } catch { return null; } })();
  const setFilter = (f: { gameIds?: number[]; tags?: string[] }) => onFilter?.(JSON.stringify(f));
  const saveReel = () => {
    const title = tagFilter ? `Tagged ${tagFilter}` : game !== null ? `Game ${game}` : 'All film';
    const id = `tagging:${filter}`;
    try { source.send('FilmSaveCutUp', { id, title, playIds: list.rows.map((r) => r.playId), notes: {} }); setSaved(`${title} saved to cut-ups (${list.rows.length} plays)`); setError(null); } catch (e) { setError((e as Error).message); }
  };
  return (
    <section aria-label="Film tagging" style={{ color: v('text.ink') }}>
      <h2>Film tagging</h2>
      {error && <p role="alert" style={{ color: v('state.bad') }}>{error}</p>}
      <label>Tag <input value={tag} onChange={(e) => setTag(e.target.value)} list="film-cause-tags" /></label>
      <datalist id="film-cause-tags">{CAUSE_TAGS.map((c) => <option key={c} value={c} />)}</datalist>
      {onFilter && (
        <p>
          <label>Game <select data-film-game value={game ?? ''} onChange={(e) => setFilter({ ...(e.target.value ? { gameIds: [Number(e.target.value)] } : {}), ...(tagFilter ? { tags: [tagFilter] } : {}) })}>
            <option value="">All games on film</option>
            {games.map((g) => <option key={g.gameId} value={g.gameId}>{`Game ${g.gameId} vs ${g.opponent} (${g.plays} plays)`}</option>)}
          </select></label>{' '}
          <button data-film-only-tag disabled={!tag.trim()} onClick={() => setFilter({ ...(game !== null ? { gameIds: [game] } : {}), tags: [tag.trim()] })}>Only plays tagged "{tag.trim() || '...'}"</button>{' '}
          <button data-film-clear disabled={filter === '{}'} onClick={() => onFilter('{}')}>Clear filter</button>
        </p>
      )}
      {saved && <p role="status" data-film-saved>{saved}.</p>}
      <p>{list.total} plays{' '}
        {onWatch && <button data-film-watch disabled={!list.rows.length} onClick={() => onWatch(list.rows.map((r) => r.playId))}>Watch these plays</button>}{' '}
        <button data-film-save-reel disabled={!list.rows.length} onClick={saveReel}>Save as a cut-up</button>
      </p>
      {list.total === 0 && <p data-film-empty>{filter === '{}' ? 'No games on film yet. Each game your team plays is filed here after the final whistle.' : 'No plays match this filter.'}</p>}
      <table>
        <thead><tr><th>Play</th><th>Situation</th><th>Formation</th><th>Coverage</th><th>Result</th><th>Tags</th><th /></tr></thead>
        <tbody>
          {list.rows.map((r) => (
            <tr key={r.playId}>
              <td><button onClick={() => onOpen?.(r.playId)}>{r.playId}</button></td>
              <td>Q{r.base.quarter} {r.base.down ? `${r.base.down}&${r.base.distance ?? '?'}` : r.base.playType} {r.base.hash}</td>
              <td>{r.base.offFormation ?? '-'}</td>
              <td>{r.coaching.values.coverage ?? 'uncharted'}{r.coaching.sources.coverage === 'staff' ? ' (staff)' : r.coaching.sources.coverage === 'user' ? ' (you)' : ''}</td>
              <td>{r.base.result.replace(/_/g, ' ')} {r.base.gainLoss}</td>
              <td>{r.tags.join(', ')}</td>
              <td>
                <button disabled={!tag.trim()} onClick={() => act('FilmTagPlay', { playId: r.playId, tag })}>Add tag</button>
                {r.coaching.sources.coverage !== 'call' && <button disabled={!tag.trim()} onClick={() => act('FilmChartPlay', { playId: r.playId, field: 'coverage', value: tag })}>Chart coverage</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
