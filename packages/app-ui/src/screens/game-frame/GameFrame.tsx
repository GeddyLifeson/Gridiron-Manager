// The game-day frame screens (G-62): pregame (I1, O2), halftime (I8.2, O2.4.4) and postgame (I10). Each draws a
// read model handed in by the host (app-services read-models/game-frame) and sends commands back; no football
// logic here. The view shapes are declared structurally below because app-ui may import only the public entry
// of app-services, which gains these models when the integrator adds them.
import type { ReactNode } from 'react';
import TEXT from './text.json';
import type { RouteTable, ScreenProps } from '../../shell/index.ts';

const STRINGS: Record<string, string> = (TEXT as { strings: Record<string, string> }).strings;

/** Screen text by id with `{slot}` filled; an unknown id shows itself so a gap is visible (O6.6.1). */
export function gt(id: string, slots: Record<string, string | number> = {}): string {
  const s = STRINGS[id];
  if (s === undefined) return id;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in slots ? String(slots[k]) : m));
}

export interface PregameView {
  minutesToKickoff: number;
  budgetLeft: number;
  kickoffDelayMin: number;
  nextDeadline: number;
  tasks: { id: string; deadline: number; costMin: number; owner: string; state: string; locked: boolean; actionable: boolean }[];
  tossOptionLost: string[];
}

export interface HalftimeView {
  workingMin: number;
  staffMin: number;
  playerMin: number;
  staffLeft: number;
  playerLeft: number;
  attending: string;
  items: { kind: string; unit: string | null; detail: string | null }[];
  uptake: { adjustmentId: string; playerId: string; word: string }[];
}

export interface PostgameView {
  gameId: string;
  handshake: { own: string; other: string; mediaNotice: boolean } | null;
  talk: { tone: string; points: string[]; fit: string } | null;
  gameBalls: { receiver: string; reason: string }[];
  injuries: { playerId: string; bodyPart: string; firstRead: string; inProtocol: boolean; finishedGame: boolean }[];
  media: { held: boolean; questions: number; answers: { question: number; style: string }[] } | null;
  dayAfter: string | null;
  officeReplies: { playId: string; reply: string }[];
}

/** A command as app-services defines it (commands/game-frame); sent through the host. */
export interface FrameCommand { type: string; [k: string]: unknown }

/** The live frame around a game (app-services read-models/game-frame host): phase, choices and the box score. */
export interface FrameExtras {
  phase: 'pregame' | 'live' | 'halftime' | 'postgame' | 'done';
  refused: string | null;
  planLocked: boolean;
  choices: {
    talkThemes: readonly string[]; adjustmentKinds: readonly string[]; tones: readonly string[]; answerStyles: readonly string[];
    dayAfter: readonly string[]; ballCandidates: readonly { id: string; name: string; reason: string }[]; question: { n: number; topic: string } | null;
    /** Plan calls off the sheet that a halftime new call can put on it. */
    newCalls?: readonly { id: string; label: string }[];
  };
  box: { side: 0 | 1; points: number; totals: Record<string, number> }[];
  players: { side: 0 | 1; playerId: number; name: string; line: string }[];
  teamNames: [string, string];
  userSide: 0 | 1;
}

export interface GameFrameSource {
  pregame(): PregameView | null;
  halftime(): HalftimeView | null;
  postgame(): PostgameView | null;
  send(c: FrameCommand): void;
  /** The live frame's phase, choices and box score; absent on a source with no live game behind it. */
  extras?(): FrameExtras | null;
  /** Leaves the postgame for the office (the final goes back into the season). */
  done?(): void;
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);
const stateLabel = (state: string, locked: boolean) => (locked && state === 'open' ? gt('gf.state.locked') : gt(`gf.state.${state}`) + (locked ? `, ${gt('gf.state.locked')}` : ''));

export function PregameScreen({ view, send, readOnly, extras = null }: { view: PregameView | null; send: (c: FrameCommand) => void; readOnly: boolean; extras?: FrameExtras | null }): ReactNode {
  if (!view) return <p className="gm-line">{gt('gf.noData')}</p>;
  const talk = view.tasks.find((t) => t.id === 'talk' && t.actionable);
  return (
    <section className="gf-pregame" aria-label={gt('gf.pregame.tasks')} data-frame-phase={extras?.phase ?? ''}>
      {extras ? <FrameStatus extras={extras} /> : null}
      <p role="timer" aria-live="polite">{gt('gf.pregame.countdown', { min: view.minutesToKickoff })}</p>
      {view.kickoffDelayMin > 0 ? <p>{gt('gf.pregame.delay', { min: view.kickoffDelayMin })}</p> : null}
      <p>{gt('gf.pregame.budget', { min: fmt(view.budgetLeft) })}</p>
      <p className="gm-line">{gt('gf.pregame.next', { min: view.nextDeadline })}</p>
      {view.tossOptionLost.length ? <p role="alert">{gt('gf.pregame.tossLost', { who: view.tossOptionLost.join(', ') })}</p> : null}
      <table>
        <thead>
          <tr>
            <th scope="col">{gt('gf.pregame.col.task')}</th><th scope="col">{gt('gf.pregame.col.deadline')}</th><th scope="col">{gt('gf.pregame.col.cost')}</th>
            <th scope="col">{gt('gf.pregame.col.owner')}</th><th scope="col">{gt('gf.pregame.col.state')}</th><th scope="col"><span className="gm-line">{gt('gf.pregame.do')}</span></th>
          </tr>
        </thead>
        <tbody>
          {view.tasks.map((t) => (
            <tr key={t.id} data-task={t.id}>
              <th scope="row">{gt(`gf.task.${t.id}`)}</th>
              <td>{t.deadline === 0 ? gt('gf.pregame.atKickoff') : gt('gf.pregame.tMinus', { min: t.deadline })}</td>
              <td>{fmt(t.costMin)}</td>
              <td>{t.owner === 'user' ? gt('gf.owner.user') : t.owner}</td>
              <td>{stateLabel(t.state, t.locked)}</td>
              <td>{t.actionable && !readOnly ? <button type="button" data-frame-cmd="pregame.do_task" data-task-do={t.id} onClick={() => send({ type: 'pregame.do_task', task: t.id })}>{gt('gf.pregame.do')}</button> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {talk && extras && !readOnly ? (
        <p data-talk-themes>
          {gt('gf.pregame.talkPick')}{' '}
          {extras.choices.talkThemes.map((th) => <button key={th} type="button" data-frame-cmd="pregame.talk" data-theme={th} onClick={() => send({ type: 'pregame.do_task', task: 'talk', theme: th })}>{gt(`gf.theme.${th}`)}</button>)}
        </p>
      ) : null}
      {readOnly || (extras && extras.phase !== 'pregame') ? null : (
        <p>
          <button type="button" data-frame-cmd="pregame.advance" onClick={() => send({ type: 'pregame.advance' })}>{gt('gf.pregame.advance')}</button>{' '}
          <button type="button" data-frame-cmd="pregame.run_to_kickoff" onClick={() => send({ type: 'pregame.run_to_kickoff' })}>{gt('gf.pregame.kickoff')}</button>
        </p>
      )}
    </section>
  );
}

export function HalftimeScreen({ view, send, readOnly = true, extras = null }: { view: HalftimeView | null; send?: (c: FrameCommand) => void; readOnly?: boolean; extras?: FrameExtras | null }): ReactNode {
  const acting = !!send && !readOnly && extras?.phase === 'halftime';
  if (!view) {
    if (!acting) return <p className="gm-line">{extras && extras.phase !== 'halftime' ? gt('gf.half.notYet') : gt('gf.noData')}</p>;
    return (
      <section className="gf-halftime" data-frame-phase="halftime">
        <FrameStatus extras={extras!} />
        <p>{gt('gf.half.pick')}</p>
        {UNITS.map((u) => <button key={u} type="button" data-frame-cmd="halftime.open" data-unit={u} onClick={() => send!({ type: 'halftime.open', attending: u })}>{gt(`gf.unit.${u}`)}</button>)}{' '}
        <button type="button" data-frame-cmd="halftime.end" onClick={() => send!({ type: 'halftime.end' })}>{gt('gf.half.end')}</button>
      </section>
    );
  }
  return (
    <section className="gf-halftime" aria-label={gt('gf.half.items')} data-frame-phase={extras?.phase ?? ''}>
      {extras ? <FrameStatus extras={extras} /> : null}
      {acting ? <HalftimeActions view={view} send={send!} kinds={extras!.choices.adjustmentKinds} calls={extras!.choices.newCalls ?? []} themes={extras!.choices.talkThemes} /> : null}
      <p role="timer">{gt('gf.half.working', { min: fmt(view.workingMin) })}</p>
      <p>{gt('gf.half.staff', { left: fmt(view.staffLeft), total: fmt(view.staffMin) })}</p>
      <p>{gt('gf.half.player', { left: fmt(view.playerLeft), total: fmt(view.playerMin) })}</p>
      <p>{gt('gf.half.attending', { unit: gt(`gf.unit.${view.attending}`) })}</p>
      <h2>{gt('gf.half.items')}</h2>
      {view.items.length === 0 ? <p className="gm-line">{gt('gf.half.none')}</p> : (
        <ol>{view.items.map((i, k) => <li key={k}>{[i.kind, i.unit ? gt(`gf.unit.${i.unit}`) : null, i.detail].filter(Boolean).join(' · ')}</li>)}</ol>
      )}
      {view.uptake.length ? (
        <>
          <h2>{gt('gf.half.uptake')}</h2>
          <ul>{view.uptake.map((u) => <li key={`${u.adjustmentId}:${u.playerId}`}>{u.playerId}: {gt(`gf.word.${u.word}`)}</li>)}</ul>
        </>
      ) : null}
    </section>
  );
}

export function PostgameScreen({ view, send, readOnly = true, extras = null, navigate, done }: { view: PostgameView | null; send?: (c: FrameCommand) => void; readOnly?: boolean; extras?: FrameExtras | null; navigate?: (path: string) => void; done?: () => void }): ReactNode {
  if (!view) return <p className="gm-line">{extras && extras.phase !== 'postgame' && extras.phase !== 'done' ? gt('gf.post.notYet') : gt('gf.noData')}</p>;
  const acting = !!send && !readOnly && extras?.phase === 'postgame';
  return (
    <section className="gf-postgame" aria-label={view.gameId} data-frame-phase={extras?.phase ?? ''}>
      {extras ? <><FrameStatus extras={extras} /><BoxScore extras={extras} /></> : null}
      {acting ? <PostgameActions view={view} send={send!} extras={extras!} /> : null}
      {extras && navigate ? <p><button type="button" data-frame-cmd="postgame.film" onClick={() => navigate('/film/room')}>{gt('gf.post.film')}</button>{done ? <>{' '}<button type="button" data-frame-cmd="postgame.done" onClick={done}>{gt('gf.post.done')}</button></> : null}</p> : null}
      {view.handshake ? <p>{gt('gf.post.handshake', { own: view.handshake.own, other: view.handshake.other })}{view.handshake.mediaNotice ? ` ${gt('gf.post.noticed')}` : ''}</p> : null}
      {view.talk ? <p>{gt('gf.post.talk', { tone: view.talk.tone })} {gt(`gf.post.fit.${view.talk.fit}`)}</p> : null}
      {view.gameBalls.length ? (<><h2>{gt('gf.post.balls')}</h2><ul>{view.gameBalls.map((b) => <li key={b.receiver}>{b.receiver}: {b.reason}</li>)}</ul></>) : null}
      {view.injuries.length ? (
        <>
          <h2>{gt('gf.post.injuries')}</h2>
          <ul>{view.injuries.map((l) => <li key={l.playerId}>{l.playerId}, {l.bodyPart}: {l.firstRead.replace(/_/g, ' ')}{l.inProtocol ? `, ${gt('gf.post.protocol')}` : ''}</li>)}</ul>
        </>
      ) : null}
      {view.media ? (view.media.held ? <p>{gt('gf.post.media')}: {gt('gf.post.mediaQuestions', { n: view.media.questions })}</p> : <p role="alert">{gt('gf.post.mediaSkipped')}</p>) : null}
      {view.dayAfter ? <p>{gt('gf.post.dayAfter', { choice: gt(`gf.day.${view.dayAfter}`) })}</p> : null}
      {view.officeReplies.length ? (<><h2>{gt('gf.post.office')}</h2><ul>{view.officeReplies.map((o) => <li key={o.playId}>{o.playId}: {gt(`gf.reply.${o.reply}`)}</li>)}</ul></>) : null}
    </section>
  );
}

/** Route entries for the shell's route table, keyed by registry id (game.pregame, game.halftime, game.postgame). */
export function gameFrameRoutes(source: GameFrameSource): RouteTable {
  const ex = () => source.extras?.() ?? null;
  return {
    'game.pregame': { render: (p: ScreenProps) => <PregameScreen view={source.pregame()} send={source.send} readOnly={p.readOnly} extras={ex()} /> },
    'game.halftime': { render: (p: ScreenProps) => <HalftimeScreen view={source.halftime()} send={source.send} readOnly={p.readOnly} extras={ex()} /> },
    'game.postgame': { render: (p: ScreenProps) => <PostgameScreen view={source.postgame()} send={source.send} readOnly={p.readOnly} extras={ex()} navigate={p.navigate} {...(source.done ? { done: source.done } : {})} /> },
  };
}

const UNITS = ['offense', 'defense', 'special'] as const;
const BOX_ROWS = ['pass', 'rush', 'sacks_taken', 'turnovers', 'penalties'] as const;

/** Phase, lock and the last refusal: what the frame says right now. */
export function FrameStatus({ extras }: { extras: FrameExtras }): ReactNode {
  return (
    <div data-frame-status>
      <p className="gm-line">{gt(`gf.phase.${extras.phase}`)}{extras.planLocked ? ` · ${gt('gf.planLocked')}` : ''}</p>
      {extras.refused ? <p role="alert" data-frame-refused={extras.refused}>{gt('gf.refused', { why: extras.refused.replace(/_/g, ' ') })}</p> : null}
    </div>
  );
}

const boxCell = (row: (typeof BOX_ROWS)[number], t: Record<string, number>): string => {
  const g = (k: string) => t[k] ?? 0;
  switch (row) {
    case 'pass': return `${g('pass_completions')}/${g('pass_attempts')}, ${g('pass_yards')}, ${g('pass_touchdowns')} TD`;
    case 'rush': return `${g('rush_carries')}-${g('rush_yards')}, ${g('rush_touchdowns')} TD`;
    case 'sacks_taken': return String(g('sacks_taken'));
    case 'turnovers': return String(g('pass_interceptions') + g('fumble_lost'));
    // Half-the-distance enforcement leaves fractions of a yard in the credits; a box score prints whole yards.
    case 'penalties': return `${g('penalties')}-${Math.round(g('penalty_yards'))}`;
  }
};

/** The box score (P3.1.1: a query over the plays' credits) and the leading lines. */
export function BoxScore({ extras }: { extras: FrameExtras }): ReactNode {
  if (!extras.box.length) return null;
  return (
    <section data-box-score aria-label={gt('gf.box')}>
      <h2>{gt('gf.box')}</h2>
      <table>
        <thead><tr><th scope="col">{gt('gf.box.team')}</th>{extras.box.map((b) => <th key={b.side} scope="col">{extras.teamNames[b.side]}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">{gt('gf.box.points')}</th>{extras.box.map((b) => <td key={b.side} data-box-points={b.side}>{b.points}</td>)}</tr>
          {BOX_ROWS.map((r) => <tr key={r}><th scope="row">{gt(`gf.box.${r}`)}</th>{extras.box.map((b) => <td key={b.side}>{boxCell(r, b.totals)}</td>)}</tr>)}
        </tbody>
      </table>
      {extras.players.length ? <ul data-box-players>{extras.players.filter((p) => p.side === extras.userSide).slice(0, 6).map((p) => <li key={p.playerId}>{p.name}: {p.line}</li>)}</ul> : null}
    </section>
  );
}

/** Halftime menu (I8.2.2): pick an adjustment kind for a unit, a team talk, send the other side back, openers, end. */
function HalftimeActions({ view, send, kinds, calls, themes }: { view: HalftimeView; send: (c: FrameCommand) => void; kinds: readonly string[]; calls: readonly { id: string; label: string }[]; themes: readonly string[] }): ReactNode {
  const n = view.items.length;
  const adj = (unit: string, kind: string, target = `${unit}:${kind}`) => ({ type: 'halftime.add', item: { kind: 'adjustment', adjustment: { id: `ht${n + 1}`, unit, kind, target, citedProblem: 'first_half', players: [], chosenBy: 'user' } } });
  // A new call is one installed plan call put on the sheet (I8.2.2): one button per call, none when the plan has none left.
  const cell = (k: string, u: string): ReactNode => k !== 'new_call'
    ? <button key={u} type="button" data-frame-cmd="halftime.add" data-adj={k} data-unit={u} onClick={() => send(adj(u, k))}>{gt('gf.half.add')}</button>
    : calls.length === 0 ? <span key={u}>{gt('gf.half.noCalls')}</span>
    : calls.map((c) => <button key={c.id} type="button" data-frame-cmd="halftime.new_call" data-call={c.id} data-unit={u} onClick={() => send(adj(u, k, c.id))}>{c.label}</button>);
  return (
    <div data-halftime-actions>
      <h2>{gt('gf.half.menu')}</h2>
      <table>
        <tbody>
          {kinds.map((k) => (
            <tr key={k}>
              <th scope="row">{gt(`gf.adj.${k}`)}</th>
              <td>{UNITS.filter((u) => u === view.attending).map((u) => cell(k, u))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {gt('gf.half.talk')}: {themes.map((th) => <button key={th} type="button" data-frame-cmd="halftime.talk" data-theme={th} onClick={() => send({ type: 'halftime.add', item: { kind: 'team_talk', theme: th } })}>{gt(`gf.theme.${th}`)}</button>)}{' '}
        <button type="button" data-frame-cmd="halftime.openers" onClick={() => send({ type: 'halftime.openers', unit: view.attending, calls: [] })}>{gt('gf.half.openers')}</button>{' '}
        {UNITS.filter((u) => u !== view.attending).map((u) => <button key={u} type="button" data-frame-cmd="halftime.send_back" data-unit={u} onClick={() => send({ type: 'halftime.add', item: { kind: 'send_back', unit: u } })}>{gt('gf.half.sendBack', { unit: gt(`gf.unit.${u}`) })}</button>)}{' '}
        <button type="button" data-frame-cmd="halftime.end" onClick={() => send({ type: 'halftime.end' })}>{gt('gf.half.end')}</button>
      </p>
    </div>
  );
}

/** Postgame steps (I10): handshake, talk, game balls, news conference, day after. Each step once. */
function PostgameActions({ view, send, extras }: { view: PostgameView; send: (c: FrameCommand) => void; extras: FrameExtras }): ReactNode {
  const c = extras.choices;
  return (
    <div data-postgame-actions>
      {view.handshake ? null : (
        <p data-step="handshake">{gt('gf.post.shakePick')}{' '}
          {(['normal', 'warm', 'cold', 'skipped'] as const).map((m) => <button key={m} type="button" data-frame-cmd="postgame.handshake" data-manner={m} onClick={() => send({ type: 'postgame.handshake', manner: m })}>{gt(`gf.manner.${m}`)}</button>)}
        </p>
      )}
      {view.talk ? null : (
        <p data-step="talk">{gt('gf.post.talkPick')}{' '}
          {c.tones.map((t) => <button key={t} type="button" data-frame-cmd="postgame.talk" data-tone={t} onClick={() => send({ type: 'postgame.talk', tone: t, points: [], callouts: [] })}>{gt(`gf.tone.${t}`)}</button>)}
        </p>
      )}
      {view.gameBalls.length || !c.ballCandidates.length ? null : (
        <p data-step="balls">{gt('gf.post.ballPick')}{' '}
          {c.ballCandidates.map((b) => <button key={b.id} type="button" data-frame-cmd="postgame.game_balls" data-ball={b.id} onClick={() => send({ type: 'postgame.game_balls', receivers: [b.id] })}>{b.name}</button>)}
        </p>
      )}
      {view.media ? null : (
        <div data-step="media">
          {c.question ? <p>{gt('gf.post.question', { n: c.question.n, topic: gt(`gf.topic.${c.question.topic}`) })}</p> : null}
          {c.question ? c.answerStyles.map((a) => <button key={a} type="button" data-frame-cmd="postgame.answer" data-style={a} onClick={() => send({ type: 'postgame.answer', question: c.question!.n, style: a })}>{gt(`gf.style.${a}`)}</button>) : null}{' '}
          <button type="button" data-frame-cmd="postgame.skip_media" onClick={() => send({ type: 'postgame.skip_media' })}>{gt('gf.post.skip')}</button>
        </div>
      )}
      {view.dayAfter ? null : (
        <p data-step="day-after">{gt('gf.post.dayPick')}{' '}
          {c.dayAfter.map((d) => <button key={d} type="button" data-frame-cmd="postgame.day_after" data-day={d} onClick={() => send({ type: 'postgame.day_after', choice: d })}>{gt(`gf.day.${d}`)}</button>)}
        </p>
      )}
    </div>
  );
}

/** Every text id the screens use exists (O6.6.1); returns the missing ones. */
export function missingText(ids: readonly string[]): string[] {
  return ids.filter((id) => STRINGS[id] === undefined);
}
