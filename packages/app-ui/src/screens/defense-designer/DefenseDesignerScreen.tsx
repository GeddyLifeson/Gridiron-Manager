// Defensive call designer screen (G-91; bible O3.2.1, O3.7.2). Centre: the field canvas with the defense
// drawn against the chosen offensive look, gap labels over the line (one name per gap; zero or two names
// flagged), zone windows for droppers; a formation switcher steps through the standard set. Left: the
// layers in order. Right: the selected defender's alignment, technique, key and responsibility by action
// (run to, run away, pass). Bottom: the checks table (one row per look) and the validator messages.
// Header: the hours strip. Draws the read model only; holds no football logic.
import { useRef, useState, type PointerEvent as RPointerEvent, type MouseEvent as RMouseEvent, type KeyboardEvent as RKeyboardEvent } from 'react';
import TEXT from './text.json';
import { fieldPalette, type FieldPalette } from '../../field-view/index.ts';
import { RUN_FAMILY_IDS, type DefenderView, type DefenseDesignerView, type DutyView, type FindingView, type GapLabelView, type HoursStripView, type RunFamilyId, type Side } from './types.ts';

const STRINGS: Record<string, string> = (TEXT as { strings: Record<string, string> }).strings;

/** Designer text by id with `{slot}` filled; an unknown id shows itself so a gap is visible (O6.6.1). */
export function dt(id: string, slots: Record<string, string | number> = {}): string {
  const s = STRINGS[id];
  if (s === undefined) return id;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in slots ? String(slots[k]) : m));
}
export const designerTextIds = (): string[] => Object.keys(STRINGS);

const side = (s: Side | null): string => (s === null ? '' : dt(`dd.side.${s}`));

/** One responsibility in words (run fit or pass job). */
export function dutyText(d: DutyView | null): string {
  if (d === null) return dt('dd.duty.none');
  switch (d.kind) {
    case 'rush': return d.delayS !== null ? dt('dd.duty.rush_delay', { side: side(d.side), gap: d.gap ?? '', s: d.delayS.toFixed(1) }) : dt('dd.duty.rush', { side: side(d.side), gap: d.gap ?? '' });
    case 'man': return d.target === null ? dt('dd.duty.man_free') : dt('dd.duty.man', { target: d.target, technique: dt(`dd.technique.${d.technique ?? 'off'}`) });
    case 'bracket': return dt('dd.duty.bracket', { target: d.target ?? '', technique: dt(`dd.technique.${d.technique ?? 'outside'}`) });
    case 'zone': return d.side !== null ? dt('dd.duty.zone_side', { area: dt(`dd.area.${d.area ?? 'hook'}`), side: side(d.side) }) : dt('dd.duty.zone', { area: dt(`dd.area.${d.area ?? 'hook'}`) });
    case 'spy': return dt('dd.duty.spy');
    case 'gap': return dt('dd.duty.gap', { side: side(d.side), gap: d.gap ?? '' });
    default: {
      const base = dt(`dd.duty.${d.kind}`);
      return d.side !== null ? dt('dd.duty.side_suffix', { duty: base, side: side(d.side) }) : base;
    }
  }
}

// ---------- canvas geometry ----------

/** Depth shown above (defense) and below (offense) the line, in yards. */
export const CANVAS_DEFENSE_DEPTH_YD = 22;
export const CANVAS_OFFENSE_DEPTH_YD = 9;
/** Label band above the defense for the gap labels, yards. */
const GAP_BAND_YD = 0;

export interface CanvasMap { readonly width: number; readonly height: number; x(py: number): number; y(px: number): number }

/** Field yards to canvas units: lateral across, depth up; the line of scrimmage sits at the offense band. */
export function canvasMap(v: Pick<DefenseDesignerView, 'field'>): CanvasMap {
  const w = 2 * v.field.halfWidthYd;
  const h = CANVAS_DEFENSE_DEPTH_YD + CANVAS_OFFENSE_DEPTH_YD + GAP_BAND_YD;
  return { width: w, height: h, x: (py) => py + v.field.halfWidthYd, y: (px) => CANVAS_DEFENSE_DEPTH_YD - px };
}

/** What a press on the board does: pick a defender, or redraw the picked one (O3.2.1 drawing). */
export type DefensePen = 'select' | 'rush' | 'zone' | 'man' | 'move';
export const DEFENSE_PENS: readonly DefensePen[] = ['select', 'rush', 'zone', 'man', 'move'];
export type DefenseDraw = { readonly kind: 'rush' | 'zone' | 'move'; readonly at: readonly [number, number] } | { readonly kind: 'man'; readonly target: string } | { readonly kind: 'clear' };

function Canvas({ v, pal, onSelect, pen = 'select', onDraw }: { v: DefenseDesignerView; pal: FieldPalette; onSelect?: (slot: string) => void; pen?: DefensePen; onDraw?: (slot: string, d: DefenseDraw) => void }) {
  const m = canvasMap(v);
  const los = m.y(0);
  const yards: number[] = [];
  for (let d = -5; d <= CANVAS_DEFENSE_DEPTH_YD; d += 5) yards.push(d);
  const svgRef = useRef<SVGSVGElement>(null);
  const press = useRef<{ slot: string; x: number; y: number } | null>(null);
  // While dragging from a defender: where the cursor is, in board yards (the defender or his new line follows it).
  const [dragAt, setDragAt] = useState<[number, number] | null>(null);
  /** Screen point to board yards: depth past the line, lateral right-positive. */
  const board = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const q = svg.createSVGPoint(); q.x = e.clientX; q.y = e.clientY;
    const u = q.matrixTransform(ctm.inverse());
    return [Math.round((CANVAS_DEFENSE_DEPTH_YD - u.y) * 10) / 10, Math.round((u.x - v.field.halfWidthYd) * 10) / 10];
  };
  const sel = v.selected;
  const drawing = onDraw !== undefined && pen !== 'select' && sel !== null;
  const place = (at: [number, number]) => { if (drawing && pen !== 'man') onDraw!(sel!, { kind: pen, at }); };
  const onFieldDown = (e: RPointerEvent) => { if (e.button === 0) e.preventDefault(); };
  const onFieldMove = (e: RPointerEvent) => {
    const p = press.current;
    if (!p || !onDraw || pen === 'select' || pen === 'man') { if (dragAt) setDragAt(null); return; }
    setDragAt(Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8 ? board(e) : null);
  };
  // Right-click a defender or his drawn line, or pick him and press Delete: take back what was drawn for him.
  const redrawn = new Set(v.redrawn ?? []);
  const clear = (slot: string) => { if (onDraw && redrawn.has(slot)) onDraw(slot, { kind: 'clear' }); };
  const onClearMenu = (slot: string) => (e: RMouseEvent) => { if (!onDraw) return; e.preventDefault(); e.stopPropagation(); clear(slot); };
  const onKey = (e: RKeyboardEvent) => { if ((e.key === 'Delete' || e.key === 'Backspace') && sel !== null && redrawn.has(sel)) { e.preventDefault(); clear(sel); } };
  const onFieldUp = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    setDragAt(null);
    const p = press.current; press.current = null;
    const at = board(e);
    if (!at) return;
    // Pressed on a defender and let go elsewhere: drag from him to draw (moved more than a yard); a plain click on the
    // field draws for the defender already picked.
    if (p && onDraw && pen !== 'select' && pen !== 'man') {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) onDraw(p.slot, { kind: pen, at });
      return;
    }
    if (!p) place(at);
  };
  const gapAt = (side: Side | null, gap: string | null): number | null => v.gaps.find((g) => g.side === side && g.gap === gap)?.y ?? null;
  const byRole = new Map(v.offense.map((o) => [o.role, o]));
  return (
    <svg ref={svgRef} className="gm-dd-canvas" data-view="canvas" data-pen={pen} viewBox={`0 0 ${m.width.toFixed(2)} ${m.height.toFixed(2)}`} role="img" aria-label={dt('dd.canvas', { look: v.look.name })}
      onPointerDown={onFieldDown} onPointerUp={onFieldUp} onPointerMove={onFieldMove} onPointerLeave={() => { press.current = null; setDragAt(null); }}
      tabIndex={onDraw ? 0 : undefined} onKeyDown={onDraw ? onKey : undefined}>
      <defs>
        <marker id="gm-dd-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill={pal.flag} />
        </marker>
      </defs>
      <rect x={0} y={0} width={m.width} height={m.height} fill={pal.turf} />
      {yards.map((d) => <line key={`yl${d}`} x1={0} x2={m.width} y1={m.y(d)} y2={m.y(d)} stroke={pal.lines} strokeWidth={0.08} opacity={0.5} />)}
      {[-v.field.hashYd, v.field.hashYd].map((h) => <line key={`h${h}`} data-hash={h} x1={m.x(h)} x2={m.x(h)} y1={0} y2={m.height} stroke={pal.lines} strokeWidth={0.12} strokeDasharray="0.4 0.6" />)}
      <line data-los="" x1={0} x2={m.width} y1={los} y2={los} stroke={pal.scrimmage} strokeWidth={0.18} />
      {v.defenders.filter((d) => d.zone !== null).map((d) => (
        <rect key={`z${d.slot}`} data-zone={d.slot} x={m.x(Math.min(d.zone!.y0, d.zone!.y1))} y={m.y(Math.max(d.zone!.d0, d.zone!.d1))}
          width={Math.abs(d.zone!.y1 - d.zone!.y0)} height={Math.abs(d.zone!.d1 - d.zone!.d0)} fill={pal.cue} opacity={v.selected === d.slot ? 0.35 : 0.12} />
      ))}
      {v.motion !== null && (() => {
        const p = v.offense.find((o) => o.role === v.motion!.role);
        return p ? <line data-motion={p.role} x1={m.x(p.py)} x2={m.x(v.motion!.toPy)} y1={m.y(p.px)} y2={m.y(p.px)} stroke={pal.inkDark} strokeWidth={0.12} strokeDasharray="0.5 0.3" /> : null;
      })()}
      {v.defenders.map((d) => {
        // Each defender's pass job drawn from him: a rush arrow into his gap, a line to his man, a drop to his window.
        const j = d.pass, x0 = m.x(d.py), y0 = m.y(d.px), on = v.selected === d.slot;
        const w = on ? 0.22 : 0.12, op = on ? 1 : 0.7;
        if (j.kind === 'rush') {
          const gy = gapAt(j.side, j.gap);
          return gy === null ? null : <line key={`j${d.slot}`} onContextMenu={onClearMenu(d.slot)} data-job="rush" data-for={d.slot} x1={x0} y1={y0} x2={m.x(gy)} y2={los - 0.2} stroke={pal.flag} strokeWidth={w} opacity={op} markerEnd="url(#gm-dd-arrow)" />;
        }
        if ((j.kind === 'man' || j.kind === 'bracket') && j.target !== null) {
          const t = byRole.get(j.target);
          return t ? <line key={`j${d.slot}`} onContextMenu={onClearMenu(d.slot)} data-job="man" data-for={d.slot} x1={x0} y1={y0} x2={m.x(t.py)} y2={m.y(t.px)} stroke={pal.safeLight} strokeWidth={w} opacity={op} strokeDasharray="0.4 0.25" /> : null;
        }
        if (j.kind === 'zone' && d.zone !== null) {
          const cy = (d.zone.y0 + d.zone.y1) / 2, cd = (d.zone.d0 + d.zone.d1) / 2;
          return <line key={`j${d.slot}`} onContextMenu={onClearMenu(d.slot)} data-job="zone" data-for={d.slot} x1={x0} y1={y0} x2={m.x(cy)} y2={m.y(Math.min(cd, CANVAS_DEFENSE_DEPTH_YD - 1))} stroke={pal.cue} strokeWidth={w} opacity={op} />;
        }
        return null;
      })}
      {v.offense.map((p) => (
        <g key={`o${p.role}`} data-off={p.role} data-eligible={p.eligible ? '1' : '0'}
          style={drawing && pen === 'man' && p.eligible ? { cursor: 'pointer' } : undefined}
          onPointerUp={drawing && pen === 'man' && p.eligible ? (e) => { e.stopPropagation(); press.current = null; onDraw!(sel!, { kind: 'man', target: p.role }); } : undefined}>
          <circle cx={m.x(p.py)} cy={m.y(p.px)} r={0.55} fill={p.eligible ? pal.safeLight : pal.inkLight} stroke={pal.inkDark} strokeWidth={0.08} />
          <text x={m.x(p.py)} y={m.y(p.px) + 0.25} fontSize={0.65} textAnchor="middle" fill={pal.inkDark}>{p.role}</text>
        </g>
      ))}
      {v.gaps.map((g) => <GapMark key={`g${g.side}${g.gap}`} g={g} m={m} pal={pal} los={los} />)}
      {dragAt && press.current && pen !== 'move' && (() => {
        // Dragging a rush, zone or man line out of a defender: a line from him to the cursor until it is let go.
        const d = v.defenders.find((x) => x.slot === press.current!.slot);
        return d ? <line data-drag-line={d.slot} x1={m.x(d.py)} y1={m.y(d.px)} x2={m.x(dragAt[1])} y2={m.y(dragAt[0])} stroke={pal.flag} strokeWidth={0.15} strokeDasharray="0.4 0.3" /> : null;
      })()}
      {v.defenders.map((d0) => {
        // The defender being moved follows the cursor; he lands on the nearest half yard when let go.
        const d = dragAt && pen === 'move' && press.current?.slot === d0.slot ? { ...d0, px: dragAt[0], py: dragAt[1] } : d0;
        return (
        <g key={`d${d.slot}`} data-def={d.slot} data-selected={v.selected === d.slot ? '1' : '0'} data-redrawn={redrawn.has(d.slot) ? '1' : '0'}
          onContextMenu={onClearMenu(d.slot)}
          onPointerDown={onSelect ? (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); svgRef.current?.focus({ preventScroll: true }); press.current = { slot: d.slot, x: e.clientX, y: e.clientY }; onSelect(d.slot); } : undefined}
          style={onSelect ? { cursor: 'pointer' } : undefined}>
          {v.selected === d.slot && <circle cx={m.x(d.py)} cy={m.y(d.px)} r={0.95} fill="none" stroke={pal.flag} strokeWidth={0.12} />}
          <text x={m.x(d.py)} y={m.y(d.px) + 0.35} fontSize={v.selected === d.slot ? 1.25 : 1.0} fontWeight={700} textAnchor="middle" fill={d.conflict ? pal.flag : pal.safeDark}>{d.slot}</text>
        </g>
        );
      })}
    </svg>
  );
}

function PenBar({ v, pen, setPen, onUndo, onReset, onPublish }: { v: DefenseDesignerView; pen: DefensePen; setPen: (p: DefensePen) => void; onUndo?: () => void; onReset?: () => void; onPublish?: () => void }) {
  const pub = v.published ?? null;
  const help = pen === 'select' ? dt('dd.pen.help.select') : v.selected === null ? dt('dd.pen.help.pick') : dt(`dd.pen.help.${pen}`, { slot: v.selected });
  return (
    <div className="gm-pd-penbar" data-view="pens">
      <div role="radiogroup" aria-label={dt('dd.pen')} className="gm-inline">
        <span className="gm-label">{dt('dd.pen')}</span>
        {DEFENSE_PENS.map((p) => <button key={p} type="button" role="radio" aria-checked={pen === p} aria-pressed={pen === p} data-pen={p} onClick={() => setPen(p)}>{dt(`dd.pen.${p}`)}</button>)}
        <button type="button" data-action="undo" disabled={!onUndo || !v.canUndo} onClick={onUndo}>{dt('dd.undo')}</button>
        <button type="button" data-action="reset" disabled={!onReset || (v.redrawn ?? []).length === 0} onClick={onReset}>{dt('dd.reset')}</button>
        {onPublish && <button type="button" data-action="publish" disabled={pub !== null && !v.unpublished} onClick={onPublish}>{pub === null ? dt('dd.publish') : dt('dd.publish.again')}</button>}
        {onPublish && <span className="gm-label" data-view="published" data-version={pub ?? ''}>{pub === null ? dt('dd.published.none') : v.unpublished ? dt('dd.published.changed', { n: pub }) : dt('dd.published', { n: pub })}</span>}
      </div>
      <p className="gm-pd-status" role="status" data-view="pen-help">{help}</p>
    </div>
  );
}

function GapMark({ g, m, pal, los }: { g: GapLabelView; m: CanvasMap; pal: FieldPalette; los: number }) {
  const label = g.owners.length > 0 ? g.owners.join('+') : '?';
  return (
    <g data-gap={`${g.side}:${g.gap}`} data-flag={g.flag}>
      <text x={m.x(g.y)} y={los - 0.35} fontSize={0.55} textAnchor="middle" fill={g.flag === 'ok' ? pal.lines : pal.flag}>{`${g.gap}:${label}`}</text>
    </g>
  );
}

function HoursStrip({ h, onHandTo }: { h: HoursStripView | null; onHandTo?: () => void }) {
  if (h === null) return <div className="gm-strip" data-view="hours"><span>{dt('dd.hours.none')}</span></div>;
  return (
    <div className="gm-strip" data-view="hours">
      <span>{dt('dd.hours.used', { h: h.usedH.toFixed(1) })}</span>
      <span>{dt('dd.hours.left', { h: h.leftH.toFixed(1) })}</span>
      <span>{h.owner === 'coach' ? dt('dd.hours.owner.coach') : dt('dd.hours.owner.assistant', { name: h.ownerName })}</span>
      {h.delegable && onHandTo && <button type="button" onClick={onHandTo}>{dt('dd.hours.hand_to')}</button>}
    </div>
  );
}

function Layers({ v }: { v: DefenseDesignerView }) {
  const L = v.layers;
  const none = dt('dd.layer.none');
  const rows: [string, string][] = [
    ['package', dt('dd.layer.package_value', { name: L.package, personnel: L.personnel })],
    ['front', dt('dd.layer.front_value', { name: L.front, convention: dt(`dd.convention.${L.convention}`) })],
    ['stunts', L.stunts.length > 0 ? L.stunts.join(', ') : none],
    ['pressure', L.pressure ? dt('dd.layer.pressure_value', { name: L.pressure.name, family: dt(`dd.pfam.${L.pressure.family}`) }) : none],
    ['coverage', dt('dd.layer.coverage_value', { name: L.coverage.name, shell: dt(`dd.shell.${L.coverage.shell}`) })],
    ['checks', dt('dd.layer.checks_value', { n: L.checks })],
    ['disguise', L.disguise ? dt('dd.layer.disguise_value', { shell: dt(`dd.shell.${L.disguise.shell}`), moment: dt(`dd.moment.${L.disguise.moment}`) }) : none],
  ];
  return (
    <nav className="gm-dd-layers" data-view="layers" aria-label={dt('dd.layers')}>
      <ol>
        {rows.map(([k, val]) => <li key={k} data-layer={k}><strong>{dt(`dd.layer.${k}`)}</strong> <span>{val}</span></li>)}
      </ol>
    </nav>
  );
}

function DefenderPanel({ v }: { v: DefenseDesignerView }) {
  const d: DefenderView | undefined = v.defenders.find((x) => x.slot === v.selected);
  if (d === undefined) return <aside className="gm-dd-defender" data-view="defender"><p className="gm-line">{dt('dd.defender.none')}</p></aside>;
  const rel = d.py - v.field.ballYd;
  const rows: [string, string][] = [
    ['align', dt('dd.defender.align_value', { d: d.px.toFixed(1), y: Math.abs(rel).toFixed(1), side: side(rel < 0 ? 'left' : 'right') })],
    ['technique', d.technique ?? dt('dd.layer.none')],
    ['key', d.key ?? dt('dd.defender.key_none')],
    ['run_to', dutyText(d.runTo)],
    ['run_away', dutyText(d.runAway)],
    ['pass', dutyText(d.pass)],
  ];
  if (d.gapControl !== null) rows.splice(2, 0, ['gap_control', dt(`dd.defender.gap_control.${d.gapControl}`)]);
  return (
    <aside className="gm-dd-defender" data-view="defender" data-slot={d.slot} aria-label={dt('dd.defender')}>
      <h3>{dt('dd.defender.head', { slot: d.slot, pos: d.pos })}</h3>
      <dl>
        {rows.map(([k, val]) => [<dt key={`k${k}`}>{dt(`dd.defender.${k}`)}</dt>, <dd key={`v${k}`} data-row={k}>{val}</dd>])}
      </dl>
      {d.inBox && <p className="gm-line" data-flag="in_box">{dt('dd.defender.in_box')}</p>}
      {d.conflict && <p className="gm-line" data-flag="conflict">{dt('dd.defender.conflict')}</p>}
    </aside>
  );
}

function ChecksTable({ v, onLook }: { v: DefenseDesignerView; onLook?: (id: string) => void }) {
  return (
    <table className="gm-table" data-view="checks">
      <caption>{dt('dd.checks')}</caption>
      <thead><tr>{['look', 'box', 'check', 'adjustment'].map((k) => <th key={k} scope="col">{dt(`dd.checks.${k}`)}</th>)}</tr></thead>
      <tbody>
        {v.checks.map((r) => (
          <tr key={r.lookId} data-look={r.lookId} data-current={r.lookId === v.look.id ? '1' : '0'}>
            <th scope="row">{onLook ? <button type="button" onClick={() => onLook(r.lookId)}>{r.lookName}</button> : r.lookName}</th>
            <td>{r.box}</td>
            <td>{r.checkId ?? dt('dd.checks.none')}</td>
            <td>{r.note ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Findings({ v }: { v: DefenseDesignerView }) {
  if (v.findings.length === 0) return <section data-view="findings"><h3>{dt('dd.findings')}</h3><p className="gm-line">{dt('dd.findings.none')}</p></section>;
  const lookName = new Map(v.looks.map((l) => [l.id, l.name]));
  const line = (f: FindingView): string => (f.lookId !== null && f.lookId !== v.look.id ? dt('dd.findings.other_look', { look: lookName.get(f.lookId) ?? f.lookId, message: f.message }) : f.message);
  return (
    <section data-view="findings" aria-label={dt('dd.findings')}>
      <h3>{dt('dd.findings')}</h3>
      <ul>
        {v.findings.map((f, i) => (
          <li key={i} data-severity={f.severity} data-code={f.code} data-look={f.lookId ?? ''}>
            <strong>{dt(`dd.severity.${f.severity}`)}</strong> <span>{line(f)}</span>{f.ruleKey !== null && <em> {dt('dd.findings.rule', { key: f.ruleKey })}</em>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface DefenseDesignerScreenProps {
  readonly view: DefenseDesignerView;
  readonly theme?: 'light' | 'dark' | 'high-contrast';
  onLook?(lookId: string): void;
  onSelect?(slot: string): void;
  onFamily?(family: RunFamilyId): void;
  onHandTo?(): void;
  /** Redraw one defender by hand (absent: a read-only board). */
  onDraw?(slot: string, draw: DefenseDraw): void;
  onUndo?(): void;
  onReset?(): void;
  /** Put the call as drawn in the playbook, callable on the defensive sheet and played as drawn in games. */
  onPublish?(): void;
  /** Open another call. */
  onCall?(callId: string): void;
}

export function DefenseDesignerScreen({ view: v, theme = 'light', onLook, onSelect, onFamily, onHandTo, onDraw, onUndo, onReset, onPublish, onCall }: DefenseDesignerScreenProps) {
  const pal = fieldPalette(theme);
  const [pen, setPen] = useState<DefensePen>('select');
  const i = v.looks.findIndex((l) => l.id === v.look.id);
  const step = (k: number) => v.looks[(i + k + v.looks.length) % v.looks.length]!.id;
  return (
    <div className="gm-screen gm-dd" data-screen="defense-designer" data-call={v.callId} data-status={v.status}>
      <header>
        <h2>{dt('dd.call', { name: v.callName })} <span data-status={v.status}>{dt(`dd.status.${v.status}`)}</span></h2>
        {v.calls && v.calls.length > 1 && (
          <label>{dt('dd.calls')}{' '}
            <select data-view="calls" value={v.callId} disabled={!onCall} onChange={onCall ? (e) => onCall(e.target.value) : undefined}>
              {v.calls.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {onDraw && (
          <details className="gm-panel gm-pd-howto" data-view="howto" open>
            <summary>{dt('dd.howto')}</summary>
            <ol>{[1, 2, 3, 4, 5].map((n) => <li key={n}>{dt(`dd.howto.${n}`)}</li>)}</ol>
          </details>
        )}
        <HoursStrip h={v.hours} onHandTo={onHandTo} />
      </header>
      <div className="gm-dd-body">
        <Layers v={v} />
        <main className="gm-dd-centre">
          <div className="gm-dd-switcher" data-view="switcher">
            <button type="button" aria-label={dt('dd.look.prev')} onClick={onLook ? () => onLook(step(-1)) : undefined}>{'<'}</button>
            <select aria-label={dt('dd.looks')} value={v.look.id} onChange={onLook ? (e) => onLook(e.target.value) : undefined} disabled={!onLook}>
              {v.looks.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <button type="button" aria-label={dt('dd.look.next')} onClick={onLook ? () => onLook(step(1)) : undefined}>{'>'}</button>
            <select aria-label={dt('dd.family')} value={v.family} onChange={onFamily ? (e) => onFamily(e.target.value as RunFamilyId) : undefined} disabled={!onFamily}>
              {RUN_FAMILY_IDS.map((f) => <option key={f} value={f}>{dt(`dd.family.${f}`)}</option>)}
            </select>
          </div>
          {onDraw && <PenBar v={v} pen={pen} setPen={setPen} onUndo={onUndo} onReset={onReset} onPublish={onPublish} />}
          <Canvas v={v} pal={pal} onSelect={onSelect} pen={onDraw ? pen : 'select'} onDraw={onDraw} />
          <ul className="gm-dd-summary" data-view="summary" aria-label={dt('dd.summary')}>
            <li>{dt('dd.look.personnel', { p: v.look.personnel })}</li>
            <li>{dt('dd.look.strength', { strong: side(v.strong), pass: side(v.passStrong) })}</li>
            <li data-check={v.checkApplied?.id ?? ''}>{v.checkApplied ? dt('dd.look.check', { id: v.checkApplied.id }) : dt('dd.look.no_check')}</li>
            <li>{dt('dd.summary.box', { n: v.box })}</li>
            <li>{dt('dd.summary.pressure', { n: v.pressure.rushers, family: dt(`dd.pfam.${v.pressure.family}`), deep: v.pressure.deep })}</li>
            <li>{dt('dd.summary.free', { l: v.pressure.freeLeft, r: v.pressure.freeRight })}</li>
            {v.uncovered.length > 0 && <li data-flag="uncovered">{dt('dd.summary.uncovered', { list: v.uncovered.join(', ') })}</li>}
          </ul>
          <ul className="gm-dd-gaps" data-view="gaps" aria-label={dt('dd.gaps')}>
            {v.gaps.map((g) => (
              <li key={`${g.side}${g.gap}`} data-gap={`${g.side}:${g.gap}`} data-flag={g.flag} title={g.flag === 'ok' ? undefined : dt(`dd.gap.flag.${g.flag}`)}>
                {dt('dd.gap.label', { side: side(g.side), gap: g.gap, owners: g.owners.length > 0 ? g.owners.join(', ') : dt('dd.gap.none') })}
              </li>
            ))}
          </ul>
        </main>
        <DefenderPanel v={v} />
      </div>
      <footer>
        <Findings v={v} />
        <ChecksTable v={v} onLook={onLook} />
      </footer>
    </div>
  );
}
