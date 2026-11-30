// Player grades (N1.4): the play-by-play sheet with the totals at the foot, the grade on the chosen
// scale, candidate loafs shown as prompts, and the correction list (N1.5.1). The user may regrade any
// snap; each mark is a film command.
import { useState } from 'react';
import { v } from '../../tokens/index.ts';
import type { FilmScreenSource, SnapMarkLike } from './types.ts';

/** N1.5.1 fixes the coach can set on an item: a meeting cut-up, a walkthrough rep, an individual drill, a simpler rule, or the play changed or dropped. */
export const FIXES = ['meeting_cutup', 'walkthrough', 'individual_drill', 'simpler_rule', 'drop_play', 'change_call'] as const;

export const SCALES = ['decimal', 'letter', 'hundred', 'tiers', 'assignment', 'zeroToFour'] as const;

export interface GradesScreenProps {
  readonly source: FilmScreenSource; readonly gameId: number; readonly personId: number; readonly scale?: (typeof SCALES)[number];
  /** Picks another game or player (the route keeps them in the view options). */
  readonly onPick?: (gameId: number, personId: number) => void;
}

export function GradesScreen({ source, gameId: askedGame, personId: askedPerson, scale: initial = 'decimal', onPick }: GradesScreenProps) {
  // With the hub's pickers, an unset game or player opens the newest game and its first graded player.
  const games = source.games?.() ?? null;
  const gameId = games && !games.some((g) => g.gameId === askedGame) ? games[0]?.gameId ?? askedGame : askedGame;
  const players = source.players?.(gameId) ?? null;
  const personId = players && !players.some((x) => x.personId === askedPerson) ? players[0]?.personId ?? askedPerson : askedPerson;
  const [scale, setScale] = useState<string>(initial);
  const [, bump] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const data = source.sheet(gameId, personId, scale);
  const corrections = source.corrections(gameId);
  const regrade = (r: SnapMarkLike, change: Partial<SnapMarkLike>) => {
    const m = { ...r, ...change };
    try { source.send('FilmGradeSnap', { gameId, personId, playId: r.playId, assignment: m.assignment, technique: m.technique, lostContest: m.lostContest, loaf: m.loaf, note: m.note }); setError(null); bump((n) => n + 1); } catch (e) { setError((e as Error).message); }
  };
  const setCorrection = (id: string, state: 'open' | 'accepted' | 'dismissed', fix?: string) => {
    try { source.send('FilmSetCorrection', { gameId, correctionId: id, state, ...(fix ? { fix } : {}) }); bump((n) => n + 1); } catch (e) { setError((e as Error).message); }
  };
  const s = data.sheet;
  return (
    <section aria-label="Player grades" style={{ color: v('text.ink') }}>
      <h2>Grade sheet</h2>
      {error && <p role="alert" style={{ color: v('state.bad') }}>{error}</p>}
      {games && games.length === 0 && <p data-film-empty>No games on film yet. After each game the position coaches grade every player on every snap, and the sheets appear here.</p>}
      {games && games.length > 0 && (
        <p>
          <label>Game <select data-grade-game value={gameId} onChange={(e) => onPick?.(Number(e.target.value), -1)}>
            {games.map((g) => <option key={g.gameId} value={g.gameId}>{`Game ${g.gameId} vs ${g.opponent}`}</option>)}
          </select></label>{' '}
          {players && <label>Player <select data-grade-player value={personId} onChange={(e) => onPick?.(gameId, Number(e.target.value))}>
            {players.map((x) => <option key={x.personId} value={x.personId}>{`#${x.jersey} ${x.role} (${x.snaps} snaps${x.grader === 'user' ? ', your grades' : ''})`}</option>)}
          </select></label>}
        </p>
      )}
      <label>Scale <select value={scale} onChange={(e) => setScale(e.target.value)}>{SCALES.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
      {!s ? <p>No sheet yet for this player and game.</p> : (
        <>
          <p>Graded by {s.grader === 'user' ? 'you' : 'the position coach'}. Grade {data.display}.</p>
          <table>
            <thead><tr><th>Play</th><th>Assignment</th><th>Technique</th><th>Lost rep</th><th>Loaf</th><th>Note</th></tr></thead>
            <tbody>
              {s.rows.map((r) => (
                <tr key={r.playId}>
                  <td>{r.playId}</td>
                  <td><button onClick={() => regrade(r, { assignment: r.assignment === 'right' ? 'wrong' : 'right' })}>{r.assignment}</button></td>
                  <td><button onClick={() => regrade(r, { technique: r.technique === 'plus' ? 'zero' : r.technique === 'zero' ? 'minus' : 'plus' })}>{r.technique}</button></td>
                  <td><button onClick={() => regrade(r, { lostContest: !r.lostContest })}>{r.lostContest ? 'yes' : 'no'}</button></td>
                  <td><button onClick={() => regrade(r, { loaf: !r.loaf })}>{r.loaf ? 'loaf' : r.loafCandidate ? 'check film' : '-'}</button></td>
                  <td>{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>Snaps {s.snaps} · assignments {(s.assignmentShare * 100).toFixed(1)}% · loafs {s.loafs} ({s.snaps ? (s.loafs / s.snaps).toFixed(2) : '0'} per snap) · line mark {s.zeroToFour.toFixed(1)}</p>
          <dl><dt>Coaching points</dt><dd>{s.comments.coachingPoints || '-'}</dd><dt>This week you need to work on</dt><dd>{s.comments.workOn || '-'}</dd><dt>Summary</dt><dd>{s.comments.summary || '-'}</dd></dl>
        </>
      )}
      <h3>Corrections</h3>
      <ol>
        {corrections.shown.map((c) => (
          <li key={c.id}>
            {c.concept}: {c.cause} x{c.count}{c.repeats ? `, repeated ${c.repeats}` : ''}, {c.meanEpLost.toFixed(2)} EP lost each.{' '}
            <label>Fix <select data-correction-fix value={c.fix} onChange={(e) => setCorrection(c.id, c.state, e.target.value)}>
              {FIXES.map((f) => <option key={f} value={f}>{f.replace(/_/g, ' ')}</option>)}
            </select></label>{c.forCoach ? ' (for the coach)' : ''}. [{c.state}]
            {c.state === 'accepted' && source.correctionStatus && <span data-correction-status> This week: {source.correctionStatus(gameId, c.id, c.fix)}.</span>}
            <button onClick={() => setCorrection(c.id, 'accepted')}>Accept</button>
            <button onClick={() => setCorrection(c.id, 'dismissed')}>Dismiss</button>
          </li>
        ))}
      </ol>
      {corrections.more.length > 0 && <p>{corrections.more.length} more items</p>}
    </section>
  );
}
