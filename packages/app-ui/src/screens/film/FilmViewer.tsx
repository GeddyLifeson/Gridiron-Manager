// The film viewer (O2.6.1, O2.6.2, N1.1). Field view on the left two thirds, the play's record on the
// right, a timeline with event ticks below. Keys: Space play and pause, Left and Right one tick, Shift
// with an arrow the previous or next event, Up and Down the previous or next play of the reel, R back
// to the snap, 1 to 4 speed, L loop, V the other camera angle, and A P X G T C toggle the overlays.
// PV-12 adds: H a hold marker on this tick, S the spotlight on the chosen player, D the telestrator tool
// (off, line, arrow, circle; draw with the pointer while stopped), E erase the last drawing, and a title
// card before each clip (any key skips it). Grain and vignette come from PV-18 through `look`.
// Buttons under the field do the same as the keys most people look for (2026-12-01, Marlon could not find how to
// go to the next play): previous play, play or pause, next play, and a list of every play of the reel.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FieldRenderer, fieldPalette, resolveTeamColours, type FieldGeometryLike, type TeamColours } from '../../field-view/index.ts';
import { resolveColours, v, type ThemeId, type ColourVisionId } from '../../tokens/index.ts';
import { filmLookCanvas } from '../../presentation/era/index.ts';
import { FilmTransport, ReelCursor, FILM_SPEEDS } from './transport.ts';
import { VIEW_FRAMING, ViewMemory, type FilmView } from './views.ts';
import { buildOverlays, drawOverlays, LEGEND, OVERLAY_KEYS, OVERLAY_LAYERS, type OverlayLayer, type OverlayRole } from './overlays.ts';
import { toFilmPlay } from './wire.ts';
import type { FilmPlayDataLike, FilmScreenSource, OverlayLineLike, SideLike } from './types.ts';
import { FreezeHolds, TitleCardTimer, Telestrator, titleCard, spotlightCircle, drawSpotlight, screenToField, drawCommand, eraseCommand, stockFor, TAPE_FROM_SEASON, lookActive, filmFrame, frameCounter, drawFrameCounter, drawPlainCard, type FilmLookPort, type DisplayDraw } from './presentation/index.ts';

export interface FilmViewerProps {
  readonly source: FilmScreenSource;
  readonly playIds: readonly string[];
  readonly geometry: FieldGeometryLike;
  readonly home: TeamColours;
  readonly away: TeamColours;
  /** Position room whose view choice is remembered (N1.1.1). */
  readonly room?: string;
  readonly theme?: ThemeId;
  readonly colourVision?: ColourVisionId;
  readonly guesses?: (playId: string) => readonly OverlayLineLike[];
  readonly width?: number;
  readonly height?: number;
  readonly views?: ViewMemory;
  /** World season of the film: 16mm look before 1986, videotape from 1986 (plan 2.1). Default: tape. */
  readonly season?: number;
  readonly reducedMotion?: boolean;
  /** The "plain film" switch: no grain or vignette. */
  readonly plainFilm?: boolean;
  /** Players as top-down ink figures or as the O6.3.1 marker shapes. Default ink, markers in high contrast. */
  readonly figures?: 'ink' | 'markers';
  /** The film look. Default: PV-18's era look for the theme (`filmLookCanvas`); a caller may pass its own. */
  readonly look?: FilmLookPort;
  /** PV-01 cosmetic factory, bound to the save; grain draws from `cosmetic.display` only. */
  readonly cosmetic?: (scope: { gameId: number; playNumber: number }) => { readonly display: DisplayDraw };
  /** Title cards between clips (default on). */
  readonly titleCards?: boolean;
}

/** The N1.3.2 cause words a bust can carry (the tagging screen's fixed list). */
const BUST_CAUSES = ['physical', 'technique', 'mental', 'communication', 'alignment', 'effort', 'scheme', 'freelance', 'adjustment'] as const;

const MS_PER_S = 1000, MAX_STEP_S = 0.25, OVERLAY_FONT_PX = 13, COUNTER_FONT_PX = 12, CARD_FONT_PX = 18;

export function FilmViewer(props: FilmViewerProps) {
  const { source, geometry, width = 900, height = 560, room = 'team' } = props;
  const reel = useMemo(() => new ReelCursor(props.playIds), [props.playIds]);
  const [playId, setPlayId] = useState(reel.current);
  const views = useMemo(() => props.views ?? new ViewMemory(), [props.views]);
  const [view, setView] = useState<FilmView>(views.get(room));
  const [layers, setLayers] = useState<ReadonlySet<OverlayLayer>>(new Set(['assignments']));
  const [selected, setSelected] = useState<number | null>(null);
  const [, redraw] = useState(0);
  const [annVersion, setAnnVersion] = useState(0);
  const [spotlight, setSpotlight] = useState(false);
  const [status, setStatus] = useState('');
  const holds = useMemo(() => new FreezeHolds(), [playId]);
  const [bustCause, setBustCause] = useState<string>('technique');
  const [noteDraft, setNoteDraft] = useState('');
  /** One film command from the record panel; the room keeps it with the play (N1.2.3, N1.3.2). */
  const act = (type: string, payload: unknown, done: string) => {
    try { source.send(type, payload); setAnnVersion((n) => n + 1); setStatus(done); } catch (err) { setStatus(`Not saved: ${(err as Error).message}`); }
  };
  const card = useMemo(() => new TitleCardTimer(), []);
  const tele = useMemo(() => new Telestrator(), []);
  // The record is read once per clip, so a saved drawing never resets the film; the annotation is re-read
  // after each telestrator command.
  const data: FilmPlayDataLike = useMemo(() => source.play(playId), [source, playId]);
  const fresh = useMemo(() => (annVersion === 0 ? data : source.play(playId)), [data, source, playId, annVersion]);
  const annotation = fresh.annotation;
  const responsibility = fresh.responsibility;
  useEffect(() => { setNoteDraft(data.annotation.note); }, [data]);
  const play = useMemo(() => toFilmPlay(data.record), [data]);
  const theme = props.theme ?? 'light', vision = props.colourVision ?? 'none';
  const palette = useMemo(() => fieldPalette(theme, vision), [theme, vision]);
  const defaultLook = useMemo(() => filmLookCanvas(theme, vision), [theme, vision]);
  const look: FilmLookPort = props.look ?? defaultLook;
  const overlayColours = useMemo(() => resolveColours(theme, vision).overlay as Record<OverlayRole, string>, [theme, vision]);
  const colours = useMemo(() => resolveTeamColours(props.home, props.away, { colourBlindSafe: false, palette }), [props.home, props.away, palette]);
  const userSide = data.record.viewerSide ?? data.record.situation.offenseSide;
  const renderer = useMemo(() => new FieldRenderer(play, geometry, { mode: 'film', ...VIEW_FRAMING[view], userSide, colours, palette, figures: props.figures ?? (theme === 'high-contrast' ? 'markers' : 'ink'), teams: { home: props.home, away: props.away } }), [play, geometry, colours, palette, userSide, props.figures, theme, props.home, props.away]);
  const transport = useMemo(() => { const t = new FilmTransport(renderer.frames, play.ticksPerSecond, play.events); t.seek(t.openTick); return t; }, [renderer, play]);
  const stock = stockFor(props.season ?? TAPE_FROM_SEASON);
  const looks = lookActive({ reducedMotion: props.reducedMotion ?? false, highContrast: theme === 'high-contrast', plainFilm: props.plainFilm ?? false });
  const grain = useMemo(() => (props.cosmetic ? props.cosmetic({ gameId: data.record.gameId, playNumber: data.record.playNumber }).display : null), [props.cosmetic, data.record.gameId, data.record.playNumber]);
  const fieldInk = useMemo(() => resolveColours(theme, vision).field as Record<string, string>, [theme, vision]);
  const surface = useMemo(() => resolveColours(theme, vision).surface as Record<string, string>, [theme, vision]);
  const textInk = useMemo(() => resolveColours(theme, vision).text as Record<string, string>, [theme, vision]);
  const cardNow = useMemo(() => titleCard(data.record, reel.position + 1, reel.playIds.length, data.breakdown?.call ?? null), [data, reel]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // The reel's plays for the play list: quarter, clock, down and the play (the current game's rows, one read).
  const gameOfReel = data.record.gameId;
  const playLabels = useMemo(() => {
    const rows = new Map(source.list(JSON.stringify({ gameIds: [gameOfReel] })).rows.map((x) => [x.playId, x]));
    return reel.playIds.map((id, i) => {
      const x = rows.get(id);
      if (!x) return `${i + 1}. Play ${i + 1}`;
      const t = Math.floor(x.clockTenths / 10), b = x.base;
      const what = b.down ? `${ordinal(b.down)} & ${b.distance ?? '?'}` : b.playType.replace(/_/g, ' ');
      return `${i + 1}. Q${b.quarter} ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} ${what}, ${b.result.replace(/_/g, ' ')}`;
    });
  }, [source, reel, gameOfReel]);
  const league = room === 'league';
  // The viewer takes the keyboard when it opens, so the arrows and Space work without a click first.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);
  const goPlay = (move: () => boolean) => { if (move()) setPlayId(reel.current); };

  useEffect(() => { renderer.setView(VIEW_FRAMING[view].orientation, VIEW_FRAMING[view].zoom); }, [renderer, view]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    renderer.resize(width, height, transport.tick);
    let raf = 0, prev = performance.now();
    const loop = (now: number) => {
      const dt = Math.min((now - prev) / MS_PER_S, MAX_STEP_S);
      prev = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      card.clip(playId, props.titleCards ?? true);
      if (card.tick(dt)) {
        // The leader card holds the film; the cursor does not move under it.
        if (looks) look.drawLeader(ctx, width, height, cardNow, stock);
        else drawPlainCard(ctx, width, height, cardNow, { panel: surface.panel!, ink: textInk.ink! }, CARD_FONT_PX);
        raf = requestAnimationFrame(loop);
        return;
      }
      const ended = holds.advance(transport, dt);
      renderer.update(transport.tick, dt);
      renderer.draw(ctx);
      const shapes = buildOverlays(layers, {
        frames: renderer.frames, events: play.events, ticksPerSecond: play.ticksPerSecond,
        assignments: data.record.assignments, guesses: props.guesses?.(playId) ?? [], annotation,
        pathSlots: selected === null ? data.record.slots.map((s) => s.slot) : [selected], uptoTick: transport.tick,
      });
      const pv = tele.preview;
      if (pv) shapes.push({ layer: 'telestration', kind: pv.shape, points: pv.points, dashed: false, role: 'eyeLine' });
      drawOverlays(ctx, renderer.camera, shapes, overlayColours, OVERLAY_FONT_PX);
      if (spotlight && selected !== null) drawSpotlight(ctx, width, height, spotlightCircle(renderer.frames, renderer.camera, selected, transport.tick), { scrim: fieldInk.shadow!, ring: fieldInk.cue! });
      if (looks && grain) look.drawLook(ctx, width, height, stock, grain);
      drawFrameCounter(ctx, width, height, frameCounter(filmFrame(transport.tick, transport.first, play.ticksPerSecond, stock), stock), { panel: fieldInk.inkDark!, ink: fieldInk.inkLight! }, COUNTER_FONT_PX);
      // A reel moves to the next clip without a menu (N1.1.1).
      if (ended && reel.next()) setPlayId(reel.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [renderer, transport, width, height, layers, selected, data, annotation, overlayColours, spotlight, looks, stock, grain, cardNow, fieldInk, surface, textInk, holds, card, tele, playId, look, props.titleCards]);

  const toField = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return screenToField(renderer.camera)(e.clientX - rect.left, e.clientY - rect.top);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => { if (tele.begin(toField(e), !transport.playing)) e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => { if (tele.drawing) tele.move(toField(e)); };
  const onPointerUp = () => {
    const d = tele.end();
    if (!d) return;
    try { const c = drawCommand(playId, d); source.send(c.type, c.payload); setAnnVersion((n) => n + 1); setLayers((l) => new Set([...l, 'telestration'])); setStatus(`Saved a ${d.shape} on this play`); }
    catch (err) { setStatus(`Drawing not saved: ${(err as Error).message}`); }
  };

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    // Typing in the note or picking from a list keeps its own keys.
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (card.showing) { card.skip(); e.preventDefault(); redraw((t) => t + 1); return; }
    if (k === ' ') transport.toggle();
    else if (k === 'h' || k === 'H') { const added = holds.toggle(transport.tick); setStatus(added ? `Hold set at tick ${Math.round(transport.tick)}` : 'Hold removed'); }
    else if (k === 's' || k === 'S') { if (selected === null) setStatus('Pick a player first for the spotlight'); else setSpotlight((x) => !x); }
    else if (k === 'd' || k === 'D') { const t = tele.cycle(); if (t) transport.pause(); setStatus(t ? `Drawing: ${t} (film stopped)` : 'Drawing off'); }
    else if (k === 'e' || k === 'E') {
      const n = annotation.drawings.length;
      if (n) { try { const c = eraseCommand(playId, n - 1); source.send(c.type, c.payload); setAnnVersion((x) => x + 1); setStatus('Erased the last drawing'); } catch (err) { setStatus(`Not erased: ${(err as Error).message}`); } }
    }
    else if (k === 'ArrowRight' || k === 'ArrowLeft') { const d = k === 'ArrowRight' ? 1 : -1; if (e.shiftKey) transport.jump(d); else transport.step(d); renderer.reframe(transport.tick); }
    else if (k === 'ArrowDown') { if (reel.next()) setPlayId(reel.current); }
    else if (k === 'ArrowUp') { if (reel.previous()) setPlayId(reel.current); }
    else if (k === 'r' || k === 'R') { transport.rewind(); renderer.reframe(transport.tick); }
    else if (k === '1' || k === '2' || k === '3' || k === '4') transport.speedKey(Number(k) as 1 | 2 | 3 | 4);
    else if (k === 'l' || k === 'L') transport.loop = !transport.loop;
    else if (k === 'v' || k === 'V') setView(views.toggle(room));
    else if (OVERLAY_KEYS[k.toLowerCase()]) { const layer = OVERLAY_KEYS[k.toLowerCase()]!; setLayers((s) => { const n = new Set(s); if (n.has(layer)) n.delete(layer); else n.add(layer); return n; }); }
    else return;
    e.preventDefault();
    redraw((t) => t + 1);
  };

  const r = data.record, b = r.base;
  const span = Math.max(1, transport.last - transport.first);
  const own = r.viewerSide !== null;
  return (
    <div className="film-viewer" ref={rootRef} tabIndex={0} onKeyDown={onKey} aria-label="Film viewer" style={{ display: 'flex', gap: 12, outline: 'none' }}>
      <div style={{ flex: 2 }}>
        <canvas ref={canvasRef} style={{ width, height, display: 'block', cursor: tele.tool ? 'crosshair' : 'default' }} data-testid="film-canvas" aria-label={`${VIEW_FRAMING[view].label} view`}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} />
        <p className="gm-line" aria-live="polite" data-testid="film-card">{card.showing ? cardNow.spoken : status}</p>
        <div className="film-timeline" aria-label="Timeline" style={{ position: 'relative', height: 18, background: v('surface.raised'), width }}>
          {transport.markers.map((m) => (
            <button key={m.kind} title={m.kind} aria-label={`Jump to ${m.kind}`} onClick={() => { transport.jumpTo(m.kind); renderer.reframe(transport.tick); redraw((t) => t + 1); }}
              style={{ position: 'absolute', left: `${((m.tick - transport.first) / span) * 100}%`, width: 3, height: 18, padding: 0, border: 0, background: v('accent.default') }} />
          ))}
          {holds.list.map((h) => (
            <span key={`hold-${h}`} title={`hold at tick ${h}`} aria-label={`Hold at tick ${h}`}
              style={{ position: 'absolute', left: `${((h - transport.first) / span) * 100}%`, top: 0, width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderTop: `8px solid ${v('state.caution')}`, transform: 'translateX(-5px)' }} />
          ))}
        </div>
        <input type="range" aria-label="Scrub" min={transport.first} max={transport.last} step={1} value={Math.round(transport.tick)} style={{ width }}
          onChange={(e) => { transport.seek(Number(e.target.value)); renderer.reframe(transport.tick); redraw((t) => t + 1); }} />
        <div data-film-controls style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' }}>
          <button type="button" data-film-prev disabled={reel.position === 0} onClick={() => goPlay(() => reel.previous())} title="Previous play (Up arrow)">Previous play</button>
          <button type="button" data-film-play onClick={() => { transport.toggle(); redraw((t) => t + 1); }} title="Play or pause (Space)">{transport.playing ? 'Pause' : 'Play'}</button>
          <button type="button" data-film-next disabled={reel.position >= reel.playIds.length - 1} onClick={() => goPlay(() => reel.next())} title="Next play (Down arrow)">Next play</button>
          <label>Play <select data-film-plays value={reel.position} onChange={(e) => goPlay(() => reel.go(Number(e.target.value)))}>
            {playLabels.map((l, i) => <option key={reel.playIds[i]} value={i}>{l}</option>)}
          </select></label>
        </div>
        <p className="gm-line">{VIEW_FRAMING[view].label} · speed {transport.speed}x{transport.loop ? ' · loop' : ''} · play {reel.position + 1} of {reel.playIds.length} · Up and Down arrows change play, Space plays, Left and Right step · keys 1 to {FILM_SPEEDS.length} set speed{holds.frozenAt !== null ? ` · held at tick ${holds.frozenAt}` : ''}{spotlight && selected !== null ? ` · spotlight on #${r.slots.find((x) => x.slot === selected)?.jersey ?? '?'}` : ''}{tele.tool ? ` · drawing ${tele.tool}` : ''}</p>
      </div>
      <aside style={{ flex: 1, color: v('text.ink'), background: v('surface.panel'), padding: 8 }} aria-label="Play record">
        <h3>Q{b.quarter} {b.down ? `${b.down} and ${b.distance ?? '?'}` : b.playType} at the {Math.round(b.yardLine)}</h3>
        {r.line && <p data-film-line>{r.line}</p>}
        {b.odk === 'K'
          ? (!r.line && <p>Result: {b.result.replace(/_/g, ' ')}</p>)
          : <>
            <p>Result: {b.result.replace(/_/g, ' ')}, {b.gainLoss} yd{r.epa === null ? '' : `, EPA ${r.epa.toFixed(2)}`}</p>
            <p>Formation {b.offFormation ?? 'not charted'}, personnel {r.coaching.values.personnel ?? 'not charted'}</p>
            <p>Coverage {r.coaching.values.coverage ?? 'not charted'} ({sourceWord(r.coaching.sources.coverage, league)}), front {r.coaching.values.front ?? 'not charted'}</p>
          </>}
        {own && data.breakdown && data.breakdown.call && <p>Staff on the call: {data.breakdown.call}</p>}
        {data.breakdown && data.breakdown.outcome.visibleLuck.length > 0 && <p>Seen on film: {data.breakdown.outcome.visibleLuck.join(', ').replace(/_/g, ' ')}</p>}
        {responsibility && <p data-bust>Bust: {jerseyOf(r, responsibility.personId)}, {responsibility.cause} ({responsibility.by === 'user' ? 'your call' : 'position coach'})</p>}
        {annotation.note && <p>Note: {annotation.note}</p>}
        {(annotation.tags.length > 0 || annotation.causeTags.length > 0) && <p>Tags: {[...annotation.causeTags, ...annotation.tags].join(', ')}</p>}
        <OnField record={r} name={(id) => source.personName?.(id) ?? null} selected={selected} onPick={(slot) => setSelected(slot === selected ? null : slot)} league={league} />
        <label>Player <select value={selected ?? ''} onChange={(e) => setSelected(e.target.value === '' ? null : Number(e.target.value))}>
          <option value="">All paths</option>
          {r.slots.map((s) => <option key={s.slot} value={s.slot}>#{s.jersey} {s.role}</option>)}
        </select></label>
        {selected !== null && <p>{r.assignments.find((a) => a.slot === selected)?.words ?? (own ? 'No drawn assignment for this player' : 'Opponent: assignment not known from film')}</p>}
        {own && selected !== null && r.slots.find((x) => x.slot === selected)?.side === r.viewerSide && (
          <p>
            <label>Cause <select data-bust-cause value={bustCause} onChange={(e) => setBustCause(e.target.value)}>{BUST_CAUSES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>{' '}
            <button data-assign-bust onClick={() => act('FilmAssignBust', { playId, personId: r.slots.find((x) => x.slot === selected)!.personId, cause: bustCause }, 'Bust put on this player')}>Put the bust on him</button>
          </p>
        )}
        <p>
          <label>Note <input data-film-note value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} /></label>{' '}
          <button data-save-note disabled={noteDraft === annotation.note} onClick={() => act('FilmSetNote', { playId, note: noteDraft }, 'Note saved')}>Save note</button>
        </p>
        <ul aria-label="Overlay legend">
          {OVERLAY_LAYERS.map((l) => <li key={l} style={{ opacity: layers.has(l) ? 1 : 0.5 }}>{LEGEND[l]}</li>)}
        </ul>
      </aside>
    </div>
  );
}

/**
 * The 22 on the field for this play, by side: jersey number, name and position (Marlon, 2026-11-30). Public
 * roster facts only (D1); a row picks that player for the path and assignment view, like the Player list.
 */
export function OnField({ record, name, selected, onPick, league = false }: { record: FilmPlayDataLike['record']; name: (personId: number) => string | null; selected: number | null; onPick: (slot: number) => void; readonly league?: boolean }) {
  const offense = record.situation.offenseSide;
  const kick = record.base.odk === 'K';
  const sideLabel = (side: SideLike) => side === offense ? (kick ? 'Kicking side' : 'Offense') : (kick ? 'Receiving side' : 'Defense');
  const bySide = [offense, (1 - offense) as SideLike].map((side) => ({
    side, // Slot order is the unit's own order (line first, then backs; front, backers, secondary; on a punt the
    // snapper and line, gunners, wings, protector and punter), so the list reads as the unit lines up.
    rows: record.slots.filter((x) => x.side === side).slice().sort((a, b) => a.slot - b.slot),
  }));
  const cell = { padding: '1px 6px 1px 0' } as const;
  return (
    <div data-on-field aria-label="Players on the field" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, margin: '6px 0' }}>
      {bySide.map(({ side, rows }) => (
        <table key={side} style={{ borderCollapse: 'collapse', fontSize: '0.85em' }}>
          <caption style={{ textAlign: 'left', fontWeight: 700 }}>{sideLabel(side)}{!league && record.viewerSide === side ? ' (us)' : ''}</caption>
          <thead><tr><th style={cell}>#</th><th style={cell}>Name</th><th style={cell}>Pos</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.slot} data-on-field-row={x.slot} onClick={() => onPick(x.slot)} aria-selected={selected === x.slot}
                style={{ cursor: 'pointer', background: selected === x.slot ? v('surface.raised') : undefined, color: selected === x.slot ? v('accent.default') : undefined }}>
                <td style={{ ...cell, fontWeight: 700, textAlign: 'right' }}>{x.jersey}</td>
                <td style={cell}>{name(x.personId) ?? '—'}</td>
                <td style={cell}>{x.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

const ORDINALS = ['', '1st', '2nd', '3rd', '4th'];
function ordinal(n: number): string { return ORDINALS[n] ?? `${n}th`; }
/** Where a coaching field came from; on league film the "call" is the home club's, not the user's. */
function sourceWord(s: string | undefined, league = false): string {
  return s === 'call' ? (league ? 'from the call' : 'our call') : s === 'staff' ? 'staff chart' : s === 'user' ? 'your chart' : 'not charted';
}
function jerseyOf(r: FilmPlayDataLike['record'], personId: number | null): string {
  if (personId === null) return 'nobody (scheme)';
  const s = r.slots.find((x) => x.personId === personId);
  return s ? `#${s.jersey} ${s.role}` : 'unknown player';
}
