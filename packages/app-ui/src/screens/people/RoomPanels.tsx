// The locker room's command panels (audit item 8, part 7): pick the pregame theme and postgame tone for the next
// game and give the halftime talk when a game on the console is at halftime (I1.6.1, I8.2.2, I10.2.1); act on each
// open crisis (L9.3.1); see the captains and, once a season, veto one or appoint your own (L2.2.1). Each button
// is an intent the host runs on the career year; the line it leaves (done, or why not) shows above the panels.
import { useState, type ReactNode } from 'react';
import { v } from '../../tokens/index.ts';
import { pt, type TextOf } from './view.ts';
import type { RoomIntent, UiRoomPanels } from './room-view.ts';

const box = { border: `1px solid ${v('line.default')}`, background: v('surface.panel'), padding: '8px', margin: '8px 0' };
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section aria-label={title} style={box}><h2>{title}</h2>{children}</section>;
}

function TalksPicker({ t, text, readOnly, onIntent }: { t: UiRoomPanels['talks']; text: TextOf; readOnly: boolean; onIntent(i: RoomIntent): void }) {
  return (
    <Section title={pt('pp.room.talks')}>
      <p>{pt('pp.room.talks.queued', { pregame: t.pregame ? text(`pregame.${t.pregame}`) : pt('pp.room.talks.none'), postgame: t.postgame ? text(`postgame.${t.postgame}`) : pt('pp.room.talks.none') })}</p>
      <p role="group" aria-label={pt('pp.room.talks.pregame')}>
        <strong>{pt('pp.room.talks.pregame')}:</strong>{' '}
        {t.pregameThemes.map((th) => <button key={th} type="button" disabled={readOnly} data-pregame={th} aria-pressed={t.pregame === th} onClick={() => onIntent({ kind: 'queuePregame', theme: th })}>{text(`pregame.${th}`)}</button>)}
        {' '}<button type="button" disabled={readOnly} data-pregame="none" onClick={() => onIntent({ kind: 'queuePregame', theme: null })}>{pt('pp.room.talks.skip')}</button>
      </p>
      <p role="group" aria-label={pt('pp.room.talks.postgame')}>
        <strong>{pt('pp.room.talks.postgame')}:</strong>{' '}
        {t.postgameTones.map((to) => <button key={to} type="button" disabled={readOnly} data-postgame={to} aria-pressed={t.postgame === to} onClick={() => onIntent({ kind: 'queuePostgame', tone: to })}>{text(`postgame.${to}`)}</button>)}
        {' '}<button type="button" disabled={readOnly} data-postgame="none" onClick={() => onIntent({ kind: 'queuePostgame', tone: null })}>{pt('pp.room.talks.skip')}</button>
      </p>
      {t.halftimeOpen ? (
        <p role="group" aria-label={pt('pp.room.talks.halftime')} data-halftime-open>
          <strong>{pt('pp.room.talks.halftime')}:</strong>{' '}
          {t.pregameThemes.map((th) => <button key={th} type="button" disabled={readOnly} data-halftime={th} onClick={() => onIntent({ kind: 'halftimeTalk', theme: th })}>{text(`pregame.${th}`)}</button>)}
        </p>
      ) : <p className="gm-line">{pt('pp.room.talks.halftimeClosed')}</p>}
      {t.recent.length ? (
        <><h3>{pt('pp.room.talks.recent')}</h3>
          <ul>{t.recent.map((r) => (
            <li key={r.gameId} data-talk-game={r.gameId}>
              {pt('pp.room.talks.given', { pregame: r.pregame === 'none' ? pt('pp.room.talks.none') : text(`pregame.${r.pregame}`), postgame: r.postgame === 'none' ? pt('pp.room.talks.none') : text(`postgame.${r.postgame}`) })}
              {r.halftime ? ` · ${pt('pp.room.talks.givenHalf', { halftime: text(`pregame.${r.halftime}`) })}` : ''}
            </li>
          ))}</ul></>
      ) : null}
    </Section>
  );
}

function CrisisPanel({ list, closed, readOnly, onIntent }: { list: UiRoomPanels['crises']; closed: number; readOnly: boolean; onIntent(i: RoomIntent): void }) {
  return (
    <Section title={pt('pp.room.crises')}>
      {list.length === 0 ? <p>{pt('pp.room.crises.none')}</p> : list.map((c) => (
        <div key={c.crisisId} data-crisis={c.crisisId}>
          <h3>{c.title}{c.public ? ` (${pt('pp.room.crises.public')})` : ''}</h3>
          {c.stage ? <p>{c.stage}</p> : null}
          {c.subjects.length ? <p>{pt('pp.room.crises.who', { names: c.subjects.map((s) => s.name).join(', ') })}</p> : null}
          <ul>
            {c.acts.map((a) => (
              <li key={a.actId} data-act={a.actId} data-taken={a.taken ? 'true' : 'false'}>
                <button type="button" disabled={readOnly} onClick={() => onIntent({ kind: 'crisisAct', crisisId: c.crisisId, actId: a.actId })}>{a.ask ? pt('pp.room.crises.ask', { act: a.label }) : a.label}</button>
                {' '}<span className="gm-line">{a.detail}</span>{a.taken ? <strong> {pt('pp.room.crises.taken')}</strong> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {closed ? <p className="gm-line">{pt('pp.room.crises.closed', { n: closed })}</p> : null}
    </Section>
  );
}

function CaptainsPanel({ c, text, readOnly, onIntent }: { c: UiRoomPanels['captains']; text: TextOf; readOnly: boolean; onIntent(i: RoomIntent): void }) {
  const [out, setOut] = useState<number | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const nameOf = new Map(c.roster.map((p) => [p.id, p.name] as const));
  const toggle = (id: number) => setPick((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  return (
    <Section title={pt('pp.room.captains')}>
      {c.season === null ? <p>{pt('pp.room.captains.none')}</p> : (
        <>
          <p>{pt('pp.room.captains.how', { season: c.season, method: c.method ? text(`method.${c.method}`) : '' })}</p>
          <ul>{c.list.map((x) => (
            <li key={x.id} data-captain={x.id}>
              {pt('pp.room.captains.row', { name: x.name, unit: text(`unit.${x.unit}`), votes: x.votes })}{' '}
              {c.mayChange ? <button type="button" disabled={readOnly} data-veto={x.id} aria-pressed={out === x.id} onClick={() => setOut(out === x.id ? null : x.id)}>{pt('pp.room.captains.veto')}</button> : null}
            </li>
          ))}</ul>
        </>
      )}
      {c.mayChange ? (
        <>
          {out !== null ? (
            <p role="group" aria-label={pt('pp.room.captains.replace', { name: nameOf.get(out) ?? String(out) })} data-replace-for={out}>
              <strong>{pt('pp.room.captains.replace', { name: nameOf.get(out) ?? String(out) })}</strong>{' '}
              {c.roster.filter((p) => !c.list.some((x) => x.id === p.id)).map((p) => (
                <button key={p.id} type="button" disabled={readOnly} data-replace={p.id} onClick={() => { onIntent({ kind: 'vetoCaptain', out, in: p.id }); setOut(null); }}>{p.name}</button>
              ))}
            </p>
          ) : null}
          <details>
            <summary>{pt('pp.room.captains.appoint')}</summary>
            <p role="group" aria-label={pt('pp.room.captains.appoint')}>
              {c.roster.map((p) => <button key={p.id} type="button" disabled={readOnly} data-appoint-pick={p.id} aria-pressed={pick.includes(p.id)} onClick={() => toggle(p.id)}>{p.name} ({text(`unit.${p.unit}`)})</button>)}
            </p>
            <button type="button" disabled={readOnly || pick.length === 0} data-appoint onClick={() => { onIntent({ kind: 'appointCaptains', ids: pick }); setPick([]); }}>{pt('pp.room.captains.appointGo', { n: pick.length })}</button>
          </details>
        </>
      ) : c.season !== null ? <p className="gm-line">{pt('pp.room.captains.changed')}</p> : null}
      {c.meetings.length ? <p>{pt('pp.room.captains.meetings', { n: c.meetings.length })}</p> : null}
    </Section>
  );
}

export function RoomPanels({ room, line = null, text = (k: string) => k, readOnly = false, onIntent }: { room: UiRoomPanels | null; line?: string | null; text?: TextOf; readOnly?: boolean; onIntent(i: RoomIntent): void }) {
  if (!room) return null;
  return (
    <div className="pp-room-panels" data-room-panels>
      {line ? <p role="status" data-room-line>{line}</p> : null}
      <TalksPicker t={room.talks} text={text} readOnly={readOnly} onIntent={onIntent} />
      <CrisisPanel list={room.crises} closed={room.closedCrises} readOnly={readOnly} onIntent={onIntent} />
      <CaptainsPanel c={room.captains} text={text} readOnly={readOnly} onIntent={onIntent} />
    </div>
  );
}
