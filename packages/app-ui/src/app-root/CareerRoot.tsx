// The career's composition root (O1.5.1, handoff item D): after the new-game picker starts a career, the shell
// is mounted with the office Today screen and the game-day console. Advancing to game day switches the shell to
// game mode, which opens the console; the game runs on real time and the keyboard (the play clock always
// runs); the final goes back into the season and the office shows the result and the standings.
import { createElement, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { LivePlay, type LivePlayLike } from '../presentation/live/LivePlay.tsx';
import { Shell, type RouteTable, type ShellContext } from '../shell/Shell.tsx';
import { DEFAULT_KEYMAP, type Binding } from '../shell/keymap.ts';
import { buildRoutes } from '../routes.ts';
import { CallSheet, GameConsole, type ConsoleViewModel } from '../screens/game-calling/GameConsole.tsx';
import { RoleReportPanel, SeasonLinePanel, SeatPanel, type RoleReportPanelView, type SeatCommandOut, type SeatPanelView } from '../screens/seats/SeatPanel.tsx';
import { gameCalling, type settings as appSettings } from '@gm/app-services';
import { HalftimeScreen, PostgameScreen, PregameScreen } from '../screens/game-frame/GameFrame.tsx';
import { frameSource, newFrame, type LiveFrame } from './frame.ts';
import { homeFromSeason, recordText } from './today.ts';
import { FinalPanel, PlayLog, StaffStrip, keyForIn, useLiveSession } from './ConsoleHost.tsx';
import { rt } from './text.ts';
import { v } from '../tokens/index.ts';
import { InGameDesk } from '../screens/game-calling/InGameDesk.tsx';
import { ct } from '../screens/game-calling/GameConsole.tsx';
import { deskAdd, deskSearch, searchAsked } from './desk.ts';
import { teamSources } from './sources/team.ts';
import { settingsSources, shellDisplayOf } from './sources/settings.ts';
import { fillWaitingScreens } from './waiting.ts';
import type { CareerPort, GameSession, SeasonToday, WeekProgress } from './port.ts';
import type { SoundStage } from '../audio/stage/index.ts';
import type { AdvanceTarget } from '../screens/home/view.ts';

export interface CareerRootProps {
  readonly port: CareerPort;
  readonly bindings?: readonly Binding[];
  readonly soundStage?: SoundStage | null;
  /** Clock for the live session in milliseconds (outside the core); the browser's performance clock by default. */
  readonly now?: () => number;
  /** The app's settings store (O5.3): feeds the settings screen and the shell's display and sound. */
  readonly settings?: appSettings.SettingsStore | null;
}

/** The season panel beside every screen: record, last result, the seat's table, and the staff option. */
export function SeasonPanel({ today, canDelegate, onDelegate, onOffseason }: { today: SeasonToday; canDelegate: boolean; onDelegate(): void; onOffseason?: (() => void) | undefined }): ReactNode {
  return (
    <aside aria-label={rt('root.season')} data-season style={{ padding: 8, minWidth: 260 }}>
      <h2 style={{ fontSize: 16 }}>{today.teamName}</h2>
      <p data-record>{rt('root.record', { record: recordText(today.record) })} · {today.stageLabel}</p>
      {today.lastResult ? <p data-last-result>{rt('root.lastResult', { line: today.lastResult })}</p> : null}
      {today.seasonOver ? <p data-season-over>{rt('root.seasonOver')}{today.champion ? ` ${rt('root.champion', { name: today.champion })}` : ''}</p> : null}
      {today.seasonOver && onOffseason ? <button type="button" data-offseason onClick={onOffseason}>{rt('root.offseason')}</button> : null}
      {canDelegate ? <button type="button" data-delegate onClick={onDelegate}>{rt('root.delegate')}</button> : null}
      <h3 style={{ fontSize: 14 }}>{rt('root.standings')}</h3>
      <table data-standings style={{ borderCollapse: 'collapse', fontSize: 13 }}>
        <thead><tr><th align="left">{rt('root.team')}</th><th>{rt('root.w')}</th><th>{rt('root.l')}</th><th>{rt('root.t')}</th><th>{rt('root.pf')}</th><th>{rt('root.pa')}</th></tr></thead>
        <tbody>{today.standings.map((r) => (
          <tr key={r.teamId} data-seat={r.seat ? 'true' : undefined} style={{ fontWeight: r.seat ? 700 : 400 }}>
            <td>{r.name}</td><td align="right">{r.w}</td><td align="right">{r.l}</td><td align="right">{r.t}</td><td align="right">{r.pf}</td><td align="right">{r.pa}</td>
          </tr>
        ))}</tbody>
      </table>
    </aside>
  );
}

/**
 * The week's other games while they play off the main thread: games done of the batch (P2.1.2). Shown on
 * Today, on the console after the final, and in the season panel.
 */
export function WeekProgressLine({ progress, label }: { progress: WeekProgress; label?: string | null }): ReactNode {
  return (
    <p data-week-progress role="status" aria-live="polite" className="gm-line">
      {label ? `${label} ` : null}{label && progress.total === 0 ? null : progress.total > 0 ? rt('root.weekProgress', { done: progress.done, total: progress.total }) : rt('root.weekStarting')}{' '}
      <progress max={Math.max(1, progress.total)} value={progress.done} />
    </p>
  );
}

interface LiveConsoleProps { readonly port: CareerPort; readonly session: GameSession; readonly bindings: readonly Binding[]; readonly now?: (() => number) | undefined; readonly soundStage: SoundStage | null; onDone(): void; readonly frame?: LiveFrame | null; onFrame?(): void }

/** The console route while a game is open: the live session drawn through the G-60 console. */
function LiveConsole({ port, session, bindings, now, soundStage, onDone, frame = null, onFrame }: LiveConsoleProps): ReactNode {
  // The user's seat below head coach, if he has one (G-79): he works his panel; only the head coach moves units.
  const seat = useMemo(() => port.liveSeat?.(session) ?? null, [port, session]);
  useLiveSession(session, { bindings, keysActive: true, mayMoveUnits: seat === null, ...(now ? { now } : {}) });
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // The playbook desk (search and sideline drawing) opens from its key or button; the clock keeps running.
  const [desk, setDesk] = useState(false);
  const seen = useRef(session.driver.commands.length);
  if (searchAsked(session, seen.current)) { seen.current = session.driver.commands.length; if (!desk) setDesk(true); }
  else seen.current = session.driver.commands.length;
  const keyFor = useMemo(() => keyForIn(bindings), [bindings]);
  const names = useMemo(() => port.names(session), [port, session]);
  // The frame stops the clock at halftime and opens the postgame after the final (I8.2, I10): the root redraws.
  const framePhase = frame?.phase() ?? null;
  useEffect(() => { if (framePhase === 'halftime' || framePhase === 'postgame') onFrame?.(); }, [framePhase]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = gameCalling.consoleViewOfSession(session, { keyFor }) as unknown as ConsoleViewModel;
  // The newest play the resolver drew runs on the live field and goes to the sound stage once (I9.1, O2.3.4).
  const live = port.liveField(session);
  const latest = useRef<LivePlayLike | null>(null);
  const fresh = live?.take() ?? [];
  if (fresh.length) latest.current = fresh[fresh.length - 1] as unknown as LivePlayLike;
  const log = <PlayLog lines={gameCalling.sessionPlayLog(session, names, latest.current ? 4 : 12)} />;
  const field = live && latest.current ? (
    <div data-live-field style={{ display: 'grid', gridTemplateRows: '1fr auto', height: '100%' }}>
      {createElement(LivePlay, {
        play: latest.current, stage: soundStage, geometry: live.geometry, userSide: live.userSide, level: live.level,
        home: live.colours[0], away: live.colours[1], theme: 'classic',
      })}
      {log}
    </div>
  ) : log;
  const nowS = session.driver.nowMs / 1000;
  if (seat) seat.hear(session);
  const send = (c: SeatCommandOut) => { if (seat) { seat.apply(c, session.driver.nowMs / 1000); redraw(); } };
  const lower = seat ? createElement(SeatPanel, {
    view: seat.view(nowS) as unknown as SeatPanelView, send, readOnly: session.final,
    ...(seat.calls ? { callSheet: createElement(CallSheet, { v: view }) } : {}),
  }) : undefined;
  return (
    <div data-live-console data-seat-role={seat?.role ?? 'head_coach'} data-step={session.final ? 'final' : session.driver.state.step} data-unit={session.driver.state.open?.unit ?? ''} style={{ height: '100%', position: 'relative' }}>
      {session.final ? <FinalPanel session={session} names={names} onDone={onDone} /> : <StaffStrip session={session} bindings={bindings} {...(names.staffName ? { staffName: names.staffName } : {})} />}
      {session.final && seat ? createElement(RoleReportPanel, { view: seat.report(session) as unknown as RoleReportPanelView }) : null}
      {session.final && seat ? createElement(SeasonLinePanel, { view: (port.seatSeasonLine?.(session) ?? null) as unknown as RoleReportPanelView | null }) : null}
      {!session.final ? (
        <div data-desk-layer style={{ position: 'absolute', right: 8, top: 8, zIndex: 5, maxWidth: 440, maxHeight: '70%', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          <button type="button" data-open-desk aria-expanded={desk} onClick={() => setDesk((d) => !d)}>{ct('console.playbook')}</button>
          {desk ? <div style={{ background: v('surface.panel'), overflow: 'auto' }}>{createElement(InGameDesk, { search: (t: string) => deskSearch(session, t), onAdd: (id, d) => deskAdd(session, id, d), onClose: () => setDesk(false) })}</div> : null}
        </div>
      ) : null}
      {createElement(GameConsole, { view, field, ...(lower ? { lower } : {}) })}
    </div>
  );
}

export function CareerRoot({ port, bindings = DEFAULT_KEYMAP.bindings, soundStage = null, now, settings = null }: CareerRootProps): ReactNode {
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const settingsSource = useMemo(() => (settings ? settingsSources(settings, { onApplied: bump }) : {}), [settings]);
  const settingValues = useMemo(() => settings?.all() ?? null, [settings, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const [session, setSession] = useState<GameSession | null>(null);
  // The game-day frame of the open game (pregame, halftime, postgame): kickoff waits for it (G-62).
  const frame = useMemo(() => (session ? newFrame(session, port) : null), [session, port]);
  // The week's other games while a worker pool plays them; null when nothing is running.
  const [progress, setProgress] = useState<WeekProgress | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // What a running move is, when it is not the week's other games (the offseason).
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false);
  // The last game coached on the console, kept after the console closes: its frame screens stay open read-only
  // (the post-game report, the halftime sheet, the pre-game list) until the next game (G-62, I10).
  const [lastGame, setLastGame] = useState<{ frame: LiveFrame; session: GameSession } | null>(null);
  // The shell is opened afresh on the office after a game, so it does not stay on the closed console.
  const [shellKey, nextShell] = useReducer((n: number) => n + 1, 0);
  // O1.5.1: the side panel's Hide/Show choice is kept in the user's settings (navigation.layout) across restarts.
  const layout = (settingValues?.['navigation.layout'] ?? {}) as Readonly<Record<string, unknown>>;
  const sideHidden = layout['sidePanel'] === 'hidden';
  const onSideHiddenChange = useCallback((hidden: boolean) => {
    if (!settings) return;
    const now = (settings.all()['navigation.layout'] ?? {}) as Readonly<Record<string, unknown>>;
    void settings.set('navigation.layout', { ...now, sidePanel: hidden ? 'hidden' : 'shown' });
  }, [settings]);
  const today = useMemo(() => port.today(), [port, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const gameDay = session !== null || (today.nextGame !== null && today.nextGame.daysToGame === 0);

  // Game day: the shell switches to game mode and opens the console; the game starts when it does.
  useEffect(() => {
    if (gameDay && session === null && progress === null) setSession(port.startGame());
  }, [gameDay, session, port, progress]);

  // A hub screen's edit (football desk) redraws the open screen.
  useEffect(() => port.subscribe?.(bump), [port]);

  /**
   * Runs one season move. A port that plays the other games in place returns at once; one that plays them in
   * workers returns a promise, and the screen stays live with their progress until it settles. One at a time.
   */
  const move = useCallback((go: (onProgress: (p: WeekProgress) => void) => void | Promise<void>, after?: () => void) => {
    if (running.current) return;
    setFailure(null);
    const r = go((p) => setProgress(p));
    if (!(r instanceof Promise)) { setBusy(null); after?.(); bump(); return; }
    running.current = true;
    setProgress({ done: 0, total: 0 });
    r.then(() => after?.(), (e: unknown) => setFailure(e instanceof Error ? e.message : String(e)))
      .finally(() => { running.current = false; setProgress(null); setBusy(null); bump(); });
  }, []);

  const advance = useCallback(() => move((p) => port.advanceToGameDay(p)), [port, move]);
  const step = useCallback((target: AdvanceTarget) => move((p) => (port.advance ? port.advance(target, p) : port.advanceToGameDay(p))), [port, move]);
  const done = useCallback(() => {
    const s = session;
    if (!s) return;
    frame?.close();
    if (frame && s.final) { port.keepFrame?.(s, frame.record()); setLastGame({ frame, session: s }); }
    move((p) => port.finishGame(s, p), () => { setSession(null); nextShell(); });
  }, [port, session, frame, move]);
  const delegate = useCallback(() => move((p) => port.delegateGame(p)), [port, move]);
  // The offseason hands the career a new port (the next season); the panel offers it once the season is over.
  const offseason = useMemo(() => (port.offseason ? () => { setBusy(rt('root.offseasonRunning')); move((p) => port.offseason!(p)); } : undefined), [port, move]);
  const status = progress ? <WeekProgressLine progress={progress} label={busy} /> : failure ? <p data-week-error role="alert" className="gm-line">{rt('root.weekError', { message: failure })}</p> : null;

  const routes: RouteTable = useMemo(() => {
    const t = buildRoutes({
      ...teamSources(port, bump),
      ...settingsSource,
      ...port.sources?.(),
      ...port.routeSources?.(bump),
      ...(frame && session ? { gameFrame: frameSource(frame, session, port, bump, done) } : {}),
      home: { view: () => homeFromSeason(port.today(), 0, port.week?.() ?? null), dispatch: (i) => { if (i.kind === 'advance') step(i.target); } },
    });
    // Before kickoff and at halftime the frame takes the console's place, so the game clock does not run (the
    // live loop runs only while the console is mounted); after the final the postgame sits above the final panel.
    const fsrc = frame && session ? frameSource(frame, session, port, bump, done) : null;
    const consoleOrFrame = (navigate?: (path: string) => void): ReactNode => {
      const live = createElement(LiveConsole, { port, session: session!, bindings, now, soundStage, onDone: done, frame, onFrame: bump });
      if (!frame || !fsrc) return live;
      const phase = frame.phase();
      const ex = fsrc.extras();
      if (phase === 'pregame') return <div data-frame-console="pregame">{createElement(PregameScreen, { view: fsrc.pregame(), send: fsrc.send, readOnly: false, extras: ex })}</div>;
      if (phase === 'halftime') return <div data-frame-console="halftime">{createElement(HalftimeScreen, { view: fsrc.halftime(), send: fsrc.send, readOnly: false, extras: ex })}</div>;
      if (phase === 'postgame') return <div data-frame-console="postgame">{createElement(PostgameScreen, { view: fsrc.postgame(), send: fsrc.send, readOnly: false, extras: ex, ...(navigate ? { navigate } : {}), done })}{live}</div>;
      return live;
    };
    t['game.console'] = {
      render: (p) => (
        <>
          {status}
          {session ? consoleOrFrame(p.navigate) : createElement(GameConsole, { view: null })}
        </>
      ),
    };
    // Today shows the week's other games while they play (unbuilt-work item 15).
    const todayRoute = t['office.today'];
    // The offseason window (audit item 7): before the first step of the new league year, the draft room and free
    // agency take the user's lists; the step runs the world's moves with them.
    const seatYear = port.seatWorld?.()?.year;
    const window = seatYear?.offseasonOpen === true;
    // The camp stop (world loop/preseason.ts): "Go to camp" runs the offseason moves with his lists; the clubs then
    // carry up to 90 until the season's first step cuts to 53.
    const camp = seatYear?.campOpen === true;
    if (todayRoute) {
      t['office.today'] = {
        render: (p) => (
          <>
            {status}
            {window ? (
              <section data-offseason-window aria-label={rt('root.window.draft')} className="gm-line">
                <p>{rt('root.window')}</p>
                <button type="button" data-go-draft onClick={() => p.navigate('/team/draft')}>{rt('root.window.draft')}</button>{' '}
                <button type="button" data-go-free-agency onClick={() => p.navigate('/team/free-agency')}>{rt('root.window.fa')}</button>
                {' '}<button type="button" data-go-draft-circuit onClick={() => p.navigate('/team/draft-circuit')}>{rt('root.window.circuit')}</button>
                {' '}<button type="button" data-go-camp onClick={() => { seatYear?.openCamp(); bump(); }}>{rt('root.window.camp')}</button>
              </section>
            ) : null}
            {camp ? (
              <section data-camp-open aria-label={rt('root.camp.roster')} className="gm-line">
                <p>{rt('root.camp')}</p>
                <button type="button" data-go-camp-roster onClick={() => p.navigate('/team/roster')}>{rt('root.camp.roster')}</button>
              </section>
            ) : null}
            {todayRoute.render(p)}
          </>
        ),
      };
    }
    if (!session && lastGame) {
      const last = frameSource(lastGame.frame, lastGame.session, port, bump);
      const ex = last.extras();
      const head = (key: string) => <p className="gm-line" data-last-game={key}>{rt('root.lastGame')}</p>;
      t['game.pregame'] = { render: () => <div data-frame-last="pregame">{head('pregame')}{createElement(PregameScreen, { view: last.pregame(), send: () => undefined, readOnly: true, extras: ex })}</div> };
      t['game.halftime'] = { render: () => <div data-frame-last="halftime">{head('halftime')}{createElement(HalftimeScreen, { view: last.halftime(), readOnly: true, extras: ex })}</div> };
      t['game.postgame'] = { render: (p) => <div data-frame-last="postgame">{head('postgame')}{createElement(PostgameScreen, { view: last.postgame(), readOnly: true, extras: ex, navigate: p.navigate })}</div> };
    }
    fillWaitingScreens(t, { today, gameOpen: session !== null, certified: settingValues?.['gameplay.certified'] === true });
    return t;
  }, [port, session, frame, bindings, now, soundStage, step, done, version, status, settingsSource, lastGame]); // eslint-disable-line react-hooks/exhaustive-deps

  const context: ShellContext = {
    teamName: today.teamName, record: recordText(today.record), phaseLabel: today.stageLabel,
    dateLabel: `${today.seasonYear}`, gameDay,
  };
  return (
    <Shell
      key={shellKey} routes={routes} sideHidden={sideHidden} onSideHiddenChange={onSideHiddenChange} context={context} initialPath="/office/today" onAdvance={advance} soundStage={soundStage}
      display={settingValues ? shellDisplayOf(settingValues) : { theme: 'classic' }} {...(settingValues ? { audioSettings: settingValues } : {})}
      // The console takes the whole width on game day (O2.1.1 fixed layout); the season panel returns after the game.
      sidePanel={gameDay ? undefined : <SeasonPanel today={today} canDelegate={today.nextGame !== null && progress === null} onDelegate={delegate} onOffseason={progress === null ? offseason : undefined} />}
    />
  );
}
