// The staff work week for seats below coordinator (S3.1.1 week screen; O7.3.1). The task list shows each duty
// with its due slot, hours and whether it is handed in; a film desk duty opens its form: tag rows for a breakdown,
// cards or drawings (S3.3.1, S3.3.2), the opponent tendency report (S3.4.1) or the self-scout flags (S3.4.2).
// Forms never show answers (S3.3.1 rule 6); last week's grades show accuracy by product only. A duty done on
// another screen names it. No football logic here: the view shapes are structural copies of the app-services
// staff work view (play/staff-work-view.ts).
import { createElement as h, useState, type ReactNode } from 'react';
import { v } from '../../tokens/index.ts';
import TEXT from './text.json' with { type: 'json' };
import type { ScreenProps, RouteEntry } from '../../shell/index.ts';

type Row = Readonly<Record<string, string | null>>;
interface Finding { readonly key: string; readonly share: number; readonly n: number }

/** Structural copy of the app-services StaffWorkView. */
export interface StaffWorkScreenView {
  readonly season: number;
  readonly worldWeek: number;
  readonly seatId: number;
  readonly tasks: readonly {
    readonly dutyId: string; readonly title: string; readonly kind: string; readonly tool: string; readonly ownership: string;
    readonly due: string | null; readonly hours: number; readonly handedIn: boolean; readonly form: 'rows' | 'tendency' | 'self_scout' | 'elsewhere';
  }[];
  readonly hours: number;
  readonly last: {
    readonly season: number; readonly worldWeek: number; readonly hours: number;
    readonly products: readonly {
      readonly dutyId: string; readonly title: string; readonly grade: number | null; readonly truth: number | null; readonly boss: number | null;
      readonly pending: 'boss' | 'outcome' | null; readonly late: boolean; readonly used: boolean | 'boss_decides'; readonly hours: number;
    }[];
  } | null;
}

/** Structural copy of the app-services StaffFormView. */
export type StaffFormScreenView =
  | { readonly kind: 'rows'; readonly dutyId: string; readonly title: string; readonly fields: readonly string[]; readonly rows: readonly Row[]; readonly choices: Readonly<Record<string, readonly string[]>>; readonly saved: readonly Row[] | null }
  | { readonly kind: 'tendency'; readonly dutyId: string; readonly title: string; readonly sample: number; readonly keys: readonly string[]; readonly saved: readonly Finding[] | null }
  | { readonly kind: 'self_scout'; readonly dutyId: string; readonly title: string; readonly keys: readonly string[]; readonly saved: readonly string[] | null };

export type StaffWorkScreenCommand =
  | { readonly kind: 'hand_in_rows'; readonly dutyId: string; readonly answers: readonly Row[] }
  | { readonly kind: 'hand_in_findings'; readonly dutyId: string; readonly findings: readonly Finding[] }
  | { readonly kind: 'hand_in_flags'; readonly dutyId: string; readonly keys: readonly string[] };

/** The desk's answer to a hand-in. */
export type StaffHandInResult = 'ok' | 'not_yours' | 'wrong_shape';

export interface StaffWorkScreenProps {
  readonly model: StaffWorkScreenView | null;
  readonly form: (dutyId: string) => StaffFormScreenView | null;
  readonly onCommand: (c: StaffWorkScreenCommand) => StaffHandInResult;
  /** Opens a form at once (tests, deep links). */
  readonly openDuty?: string;
}

/** Rows a tag form shows at a time (a breakdown is 60 to 80 plays a game, S3.3.1). */
export const ROWS_PER_PAGE = 20;

const fill = (s: string, vals: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vals[k] ?? ''));
const words = (s: string) => s.replace(/_/g, ' ');
const FIELD: Record<string, string> = TEXT.field;
const fieldName = (f: string) => FIELD[f] ?? words(f);
const cell = { padding: '0.25rem 0.5rem', textAlign: 'left' as const };
const num = (x: number | null) => (x === null ? '-' : String(Math.round(x)));

function TaskList({ model, onOpen }: { readonly model: StaffWorkScreenView; readonly onOpen: (dutyId: string) => void }): ReactNode {
  return h('table', null,
    h('thead', null, h('tr', null, ...[TEXT.col.task, TEXT.col.due, TEXT.col.hours, TEXT.col.tool, TEXT.col.state, ''].map((c, i) => h('th', { key: i, scope: 'col', style: cell }, c)))),
    h('tbody', null, ...model.tasks.map((t) => h('tr', { key: t.dutyId },
      h('td', { style: cell }, t.title),
      h('td', { style: cell }, t.due ?? '-'),
      h('td', { style: cell }, String(t.hours)),
      h('td', { style: cell }, words(t.tool)),
      h('td', { style: cell }, t.ownership === 'observe' ? TEXT.state.observe : t.handedIn ? TEXT.state.in : TEXT.state.open),
      h('td', { style: cell }, t.form === 'elsewhere'
        ? (t.ownership === 'observe' ? '' : fill(TEXT.elsewhere, { tool: words(t.tool) }))
        : h('button', { type: 'button', onClick: () => onOpen(t.dutyId) }, TEXT.open)),
    ))),
  );
}

function LastWeek({ last }: { readonly last: StaffWorkScreenView['last'] }): ReactNode {
  if (!last) return h('p', null, TEXT.noLast);
  return h('section', { 'aria-label': TEXT.last },
    h('h3', null, TEXT.last, ' (', fill(TEXT.week, { season: last.season, week: last.worldWeek }), ')'),
    h('table', null,
      h('thead', null, h('tr', null, ...[TEXT.col.task, TEXT.col.grade, TEXT.col.truth, TEXT.col.boss, TEXT.col.used, TEXT.col.hours].map((c, i) => h('th', { key: i, scope: 'col', style: cell }, c)))),
      h('tbody', null, ...last.products.map((p) => h('tr', { key: p.dutyId },
        h('td', { style: cell }, p.title, p.late ? ` (${TEXT.late})` : ''),
        h('td', { style: cell }, p.pending ? TEXT.pending[p.pending] : num(p.grade)),
        h('td', { style: cell }, num(p.truth)),
        h('td', { style: cell }, num(p.boss)),
        h('td', { style: cell }, p.used === 'boss_decides' ? TEXT.usedWord.boss_decides : p.used ? TEXT.usedWord.yes : TEXT.usedWord.no),
        h('td', { style: cell }, String(p.hours)),
      ))),
    ),
  );
}

function RowsForm({ form, send }: { readonly form: Extract<StaffFormScreenView, { kind: 'rows' }>; readonly send: (c: StaffWorkScreenCommand) => void }): ReactNode {
  const [answers, setAnswers] = useState<Row[]>(() => (form.saved ?? form.rows).map((r) => ({ ...r })));
  const [page, setPage] = useState(0);
  const total = answers.length;
  const from = page * ROWS_PER_PAGE;
  const to = Math.min(total, from + ROWS_PER_PAGE);
  const set = (i: number, f: string, x: string) => setAnswers((a) => a.map((r, j) => (j === i ? { ...r, [f]: x === '' ? null : x } : r)));
  return h('div', null,
    h('p', null, fill(TEXT.form.page, { from: total === 0 ? 0 : from + 1, to, total })),
    h('table', null,
      h('thead', null, h('tr', null, h('th', { scope: 'col', style: cell }, TEXT.form.row), ...form.fields.map((f) => h('th', { key: f, scope: 'col', style: cell }, fieldName(f))))),
      h('tbody', null, ...answers.slice(from, to).map((r, k) => {
        const i = from + k;
        return h('tr', { key: i },
          h('td', { style: cell }, String(i + 1)),
          ...form.fields.map((f) => h('td', { key: f, style: cell },
            h('select', { 'aria-label': `${fieldName(f)} ${i + 1}`, value: r[f] ?? '', onChange: (e: { target: { value: string } }) => set(i, f, e.target.value) },
              h('option', { value: '' }, TEXT.form.blank),
              ...(form.choices[f] ?? []).map((c) => h('option', { key: c, value: c }, words(c))),
            ))));
      })),
    ),
    h('button', { type: 'button', disabled: page === 0, onClick: () => setPage((p) => p - 1) }, TEXT.form.prev),
    h('button', { type: 'button', disabled: to >= total, onClick: () => setPage((p) => p + 1) }, TEXT.form.next),
    h('button', { type: 'button', onClick: () => send({ kind: 'hand_in_rows', dutyId: form.dutyId, answers }) }, TEXT.form.handIn),
  );
}

function TendencyForm({ form, send }: { readonly form: Extract<StaffFormScreenView, { kind: 'tendency' }>; readonly send: (c: StaffWorkScreenCommand) => void }): ReactNode {
  type Line = { claim: boolean; share: string; n: string };
  const [lines, setLines] = useState<Record<string, Line>>(() => {
    const saved = new Map((form.saved ?? []).map((f) => [f.key, f] as const));
    return Object.fromEntries(form.keys.map((k) => { const f = saved.get(k); return [k, { claim: !!f, share: f ? String(Math.round(f.share * 100)) : '', n: f ? String(f.n) : '' }]; }));
  });
  const set = (k: string, part: Partial<Line>) => setLines((l) => ({ ...l, [k]: { ...l[k]!, ...part } }));
  const findings = (): Finding[] => form.keys.filter((k) => lines[k]!.claim).map((k) => ({
    key: k, share: Math.min(1, Math.max(0, (Number(lines[k]!.share) || 0) / 100)), n: Math.max(0, Math.round(Number(lines[k]!.n) || 0)),
  }));
  return h('div', null,
    h('p', null, fill(TEXT.form.sample, { sample: form.sample })),
    h('table', null,
      h('thead', null, h('tr', null, ...[TEXT.form.claim, TEXT.form.key, TEXT.form.share, TEXT.form.n].map((c, i) => h('th', { key: i, scope: 'col', style: cell }, c)))),
      h('tbody', null, ...form.keys.map((k) => h('tr', { key: k },
        h('td', { style: cell }, h('input', { type: 'checkbox', 'aria-label': `${TEXT.form.claim} ${words(k)}`, checked: lines[k]!.claim, onChange: () => set(k, { claim: !lines[k]!.claim }) })),
        h('td', { style: cell }, words(k)),
        h('td', { style: cell }, h('input', { type: 'number', min: 0, max: 100, 'aria-label': `${TEXT.form.share} ${words(k)}`, value: lines[k]!.share, onChange: (e: { target: { value: string } }) => set(k, { share: e.target.value }) })),
        h('td', { style: cell }, h('input', { type: 'number', min: 0, 'aria-label': `${TEXT.form.n} ${words(k)}`, value: lines[k]!.n, onChange: (e: { target: { value: string } }) => set(k, { n: e.target.value }) })),
      ))),
    ),
    h('button', { type: 'button', onClick: () => send({ kind: 'hand_in_findings', dutyId: form.dutyId, findings: findings() }) }, TEXT.form.handIn),
  );
}

function FlagsForm({ form, send }: { readonly form: Extract<StaffFormScreenView, { kind: 'self_scout' }>; readonly send: (c: StaffWorkScreenCommand) => void }): ReactNode {
  const [flags, setFlags] = useState<ReadonlySet<string>>(() => new Set(form.saved ?? []));
  const toggle = (k: string) => setFlags((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return h('div', null,
    h('ul', null, ...form.keys.map((k) => h('li', { key: k },
      h('label', null, h('input', { type: 'checkbox', checked: flags.has(k), onChange: () => toggle(k) }), ' ', TEXT.form.flag, ' ', words(k)),
    ))),
    h('button', { type: 'button', onClick: () => send({ kind: 'hand_in_flags', dutyId: form.dutyId, keys: form.keys.filter((k) => flags.has(k)) }) }, TEXT.form.handIn),
  );
}

export function StaffWorkScreen({ model, form, onCommand, openDuty }: StaffWorkScreenProps): ReactNode {
  const [duty, setDuty] = useState<string | null>(openDuty ?? null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (!model) return h('section', { 'aria-label': TEXT.title, style: { color: v('text.ink') } }, h('h2', null, TEXT.title), h('p', null, TEXT.none));
  const send = (c: StaffWorkScreenCommand) => {
    const r = onCommand(c);
    setNote(r === 'ok' ? { ok: true, text: TEXT.form.saved } : { ok: false, text: TEXT.form.refused[r] });
  };
  const open = duty ? form(duty) : null;
  const body = open
    ? h('div', null,
      h('h3', null, open.title),
      open.kind === 'rows' ? h(RowsForm, { key: open.dutyId, form: open, send })
        : open.kind === 'tendency' ? h(TendencyForm, { key: open.dutyId, form: open, send })
          : h(FlagsForm, { key: open.dutyId, form: open, send }),
      h('button', { type: 'button', onClick: () => { setDuty(null); setNote(null); } }, TEXT.form.back))
    : h('div', null, h(TaskList, { model, onOpen: (d) => { setDuty(d); setNote(null); } }), h(LastWeek, { last: model.last }));
  return h('section', { 'aria-label': TEXT.title, style: { color: v('text.ink') } },
    h('h2', null, TEXT.title),
    h('p', null, fill(TEXT.week, { season: model.season, week: model.worldWeek }), '. ', fill(TEXT.hours, { hours: Math.round(model.hours * 10) / 10 })),
    note && h('p', { role: note.ok ? 'status' : 'alert', style: { color: note.ok ? v('text.ink') : v('state.bad') } }, note.text),
    body,
  );
}

/** The route entry (registry id `people.staff_work`, through the exports integrator). */
export function staffWorkRoute(getModel: (p: ScreenProps) => StaffWorkScreenView | null, form: StaffWorkScreenProps['form'], onCommand: StaffWorkScreenProps['onCommand']): RouteEntry {
  return { render: (p) => h(StaffWorkScreen, { model: getModel(p), form, onCommand }) };
}
