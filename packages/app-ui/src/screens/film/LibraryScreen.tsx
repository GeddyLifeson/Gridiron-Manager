// League film library (Marlon 2026-11-30: film of every game played in the save, league-wide, including the
// chosen history). Lists the save's film catalogue a season at a time; opening a game replays it on this engine
// into its own film room and plays it in the film viewer. A game played on an older engine keeps its score but
// can't be rebuilt, and says so. A game the history resolver played drew no paths: it opens as its play-by-play.
import { useEffect, useRef, useState } from 'react';
import { v } from '../../tokens/index.ts';
import type { TeamColours } from '../../field-view/index.ts';
import { FilmViewer } from './FilmViewer.tsx';
import type { FilmLibrarySource, LibraryBookLike, LibraryFilmLike, LibraryRowLike } from './types.ts';

export interface LibraryScreenProps {
  readonly library: FilmLibrarySource;
  /** The season shown; null: the newest on the shelf. */
  readonly season: number | null;
  /** The game open on film; null: the list. */
  readonly gameId: number | null;
  readonly onPick: (season: number, gameId: number | null) => void;
  readonly home: TeamColours;
  readonly away: TeamColours;
}

type Opened = { readonly key: string; readonly film?: LibraryFilmLike | LibraryBookLike; readonly error?: string };

export function LibraryScreen({ library, season, gameId, onPick, home, away }: LibraryScreenProps) {
  const [seasons, setSeasons] = useState<readonly number[] | null>(null);
  const [rows, setRows] = useState<{ season: number; rows: readonly LibraryRowLike[] } | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [team, setTeam] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { library.seasons().then(setSeasons, (e: unknown) => setError((e as Error).message)); }, [library]);
  const shown = season ?? (seasons && seasons.length ? seasons[seasons.length - 1]! : null);
  useEffect(() => {
    if (shown === null) return;
    let live = true;
    library.rows(shown).then((r) => { if (live) setRows({ season: shown, rows: r }); }, (e: unknown) => setError((e as Error).message));
    return () => { live = false; };
  }, [library, shown]);
  const key = shown !== null && gameId !== null ? `${shown}:${gameId}` : null;
  // The open runs again whenever the source object changes (the career rebuilds it on redraws), and the source
  // hands back the same promise for the same game, so a redraw mid-open never strands the loading line.
  const openedRef = useRef<Opened | null>(null);
  openedRef.current = opened;
  useEffect(() => {
    if (key === null || shown === null || gameId === null) return;
    const now = openedRef.current;
    if (now?.key === key && (now.film || now.error)) return;
    if (now?.key !== key) setOpened({ key });
    let live = true;
    // Let the "replaying" line draw before the replay holds the thread.
    const t = setTimeout(() => {
      library.open(shown, gameId).then((film) => { if (live) setOpened({ key, film }); }, (e: unknown) => { if (live) setOpened({ key, error: (e as Error).message }); });
    }, 0);
    return () => { live = false; clearTimeout(t); };
  }, [library, key, shown, gameId]);

  if (key !== null && shown !== null) {
    const row = rows?.rows.find((r) => r.gameId === gameId);
    const title = row ? `Week ${row.week}: ${row.away} at ${row.home}, ${row.score[1]}-${row.score[0]}` : `Game ${gameId}`;
    return (
      <section aria-label="League film" style={{ color: v('text.ink') }}>
        <h2>{title}</h2>
        <button type="button" data-library-back onClick={() => onPick(shown, null)}>Back to the {shown} games</button>
        {opened?.key === key && opened.error && <p role="alert" style={{ color: v('state.bad') }} data-library-error>This game could not be put back on film: {opened.error}</p>}
        {opened?.key === key && opened.film
          ? ('book' in opened.film
            ? <PlayBook book={opened.film.book} />
            : <FilmViewer source={opened.film.source} playIds={opened.film.playIds} geometry={opened.film.geometry} home={home} away={away} room="league" season={shown} />)
          : !(opened?.key === key && opened.error) && <p role="status" data-library-loading>{row && row.drawn === false ? 'Opening the play-by-play.' : 'Putting the game back on film.'}</p>}
      </section>
    );
  }

  return <LibraryList seasons={seasons} season={shown} rows={rows?.season === shown ? rows.rows : null} team={team} onTeam={setTeam} onPick={onPick} error={error} />;
}

/** A played-past game's play-by-play: the history resolver settles plays without moving the players, so no film. */
export function PlayBook({ book }: { readonly book: LibraryBookLike['book'] }) {
  return (
    <div data-library-book>
      <p className="gm-line">This game was played in the world's past on the fast history engine, which settles each play without moving the players, so there is no film to watch. Here is every play.</p>
      <table data-library-plays>
        <thead><tr><th>Qtr</th><th>Clock</th><th>Down</th><th>Ball</th><th>Play</th></tr></thead>
        <tbody>
          {book.map((l) => (
            <tr key={l.playNumber}><td>{l.period > 4 ? 'OT' : l.period}</td><td>{l.clock}</td><td>{l.down}</td><td>{l.ball}</td><td>{l.text}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface LibraryListProps {
  /** Seasons on the shelf, oldest first; null while loading. */
  readonly seasons: readonly number[] | null;
  readonly season: number | null;
  /** The season's games; null while loading. */
  readonly rows: readonly LibraryRowLike[] | null;
  readonly team: string;
  readonly onTeam: (team: string) => void;
  readonly onPick: (season: number, gameId: number | null) => void;
  readonly error?: string | null;
}

/** The library's list: the season picker, a team filter and the season's games. */
export function LibraryList({ seasons, season, rows, team, onTeam, onPick, error = null }: LibraryListProps) {
  const q = team.trim().toLowerCase();
  const list = (rows ?? []).filter((r) => !q || r.home.toLowerCase().includes(q) || r.away.toLowerCase().includes(q));
  return (
    <section aria-label="League film" style={{ color: v('text.ink') }}>
      <h2>League film</h2>
      {error && <p role="alert" style={{ color: v('state.bad') }}>{error}</p>}
      {seasons !== null && seasons.length === 0 && <p className="gm-line" data-film-empty>No league film yet. Every game played in this save, the chosen history included, is filed here once its week is played.</p>}
      {seasons !== null && seasons.length > 0 && (
        <p>
          <label>Season{' '}
            <select data-library-season value={season ?? ''} onChange={(e) => onPick(Number(e.target.value), null)}>
              {[...seasons].reverse().map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>{' '}
          <label>Club{' '}<input data-library-team value={team} placeholder="any club" onChange={(e) => onTeam(e.target.value)} /></label>
        </p>
      )}
      {season !== null && rows !== null && (
        <table data-library-games>
          <thead><tr><th>Week</th><th>Visitors</th><th>Home</th><th>Score</th><th /></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.gameId} data-library-game={r.gameId}>
                <td>{r.week}</td><td>{r.away}</td><td>{r.home}</td><td>{r.score[1]}-{r.score[0]}{r.mine && <> <span data-library-mine>(your game)</span></>}</td>
                <td>{r.replayable
                  ? <button type="button" data-watch-game={r.gameId} onClick={() => onPick(season, r.gameId)}>{r.drawn === false ? 'Play-by-play' : 'Watch'}</button>
                  : <span data-library-old title="Played on an older version of the game engine">Score only (older engine)</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {season !== null && rows !== null && list.length === 0 && rows.length > 0 && <p>No {season} game has a club matching "{team}".</p>}
    </section>
  );
}
