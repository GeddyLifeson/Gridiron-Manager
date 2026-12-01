// The front door: the new-game flow and the load list, both opening the career root. The phase 0
// developer panels (empty world, world summary, determinism check) show only with `devTools`.
// Screens hold no football logic and import only the public interface of app-services (P1.2.2, P1.3.2).
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  WorldService, runGolden, compareGolden, goldenInputs, VERSIONS,
  type Platform, type WorldSummaryModel, type GoldenReport, newgame, play, settings,
} from '@gm/app-services';
import { NewGameFlow } from './screens/new-game/index.ts';
import { SoundStageCaptions, type SoundStage } from './audio/stage/index.ts';
import { CareerRoot, firstTeamKey, resolverFor, startCareerSeason, type CareerDeskSave, type CareerPort, type LeagueContent } from './app-root/index.ts';
import { DEFAULT_KEYMAP } from './shell/keymap.ts';
import { rootStyle, DEFAULT_DISPLAY } from './shell/Shell.tsx';
import { shellDisplayOf } from './app-root/sources/settings.ts';
import { APP_CSS } from './theme/appCss.ts';
import { TITLE_CSS, STEPS_CSS } from './theme/titleCss.ts';
import type { gameCallingCommands, weekLoop } from '@gm/app-services';

export interface AppProps {
  platform: Platform;
  golden: GoldenReport;
  /** The sound stage built by the shell host; absent or null runs silent. */
  soundStage?: SoundStage | null;
  /** The four league files the season is built from (the shell host imports them). */
  leagueContent?: LeagueContent;
  /** The console setup for a game (the sheet bridge); by default the staff drafts both sides from the content book. */
  consoleConfig?: (ruleSetId: string, gameId: string) => gameCallingCommands.ConsoleConfig;
  /** Check entry (?quick=pro|college): a season with the level's first team, straight to the office. */
  quickCareer?: 'pro' | 'college' | null;
  /** Shows the phase 0 developer panels (the shell sets it from ?dev=1). Off for players. */
  devTools?: boolean;
  /** Where the season's other games are played: the shell's Web Worker pool (P2.1.2). Absent plays them in place. */
  weekPool?: play.WeekPool;
  /** The user's settings store, opened by the shell host (the browser: local storage). Absent keeps settings for this run only. */
  settingsStore?: settings.SettingsStore | null;
  /**
   * The new-game flow (coach, history length, the past played, review, rerun, start). Absent keeps the
   * phase 0 new-career box. `onStart` belongs to the career root; without one the phase 0 world opens.
   */
  newGame?: {
    client: newgame.NewGameClient;
    careerStartYear: number;
    now?: () => number;
    onStart?: (start: newgame.CareerStart, world: newgame.StartedWorld) => void;
  };
}

/** A save name not in `taken`: the wanted name, else its stem with the lowest free -n (career-1 taken: career-2). */
export function freeSaveName(wanted: string, taken: readonly string[]): string {
  const used = new Set(taken);
  if (wanted && !used.has(wanted)) return wanted;
  const stem = (wanted || 'career').replace(/-\d+$/, '') || 'career';
  for (let n = 1; ; n += 1) if (!used.has(`${stem}-${n}`)) return `${stem}-${n}`;
}

/** Rule set of each level's 2026 season (A2 scope: one rule year per level). */
const RULE_SET_OF = { pro: 'pro_2026', college: 'college_2026' } as const;


type Gate = { state: 'idle' | 'running' } | { state: 'done'; ok: boolean; digest: string; mismatches: string[]; seconds: number };

const box: React.CSSProperties = { border: '1px solid var(--line)', borderRadius: 8, padding: 16, margin: '12px 0', background: 'var(--panel)' };

function randomSeedHex(): string {
  // The wall clock and platform random are allowed here: world creation is outside the core (J13.4.1).
  // Marked for the PV-01 lint: fresh entropy for a new world seed, never presentation.
  const a = Math.floor(Math.random() * 0xffffffff) >>> 0; // allow-platform-random: J13.4.1
  const b = (Date.now() >>> 0) ^ Math.floor(Math.random() * 0xffffffff); // allow-platform-random: J13.4.1
  return a.toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

export function App({ platform, golden, soundStage = null, newGame, leagueContent, consoleConfig, quickCareer = null, devTools = false, weekPool, settingsStore: hostSettings = null }: AppProps) {
  // The settings store (O5.3): the host's, else one kept in memory for this run. The career root's settings screen
  // and the shell's display read it.
  const [settingsStore, setSettingsStore] = useState<settings.SettingsStore | null>(hostSettings);
  useEffect(() => {
    if (hostSettings) { setSettingsStore(hostSettings); return; }
    let live = true;
    void settings.SettingsStore.open(settings.memorySettingsBackend()).then((r) => { if (live) setSettingsStore(r.store); });
    return () => { live = false; };
  }, [hostSettings]);
  // A host without the new-game flow is the phase 0 build itself: its panels stay.
  const devPanels = devTools || !newGame;
  const [career, setCareer] = useState<CareerPort | null>(null);
  useEffect(() => {
    if (!quickCareer || !leagueContent || career) return;
    const ruleSetId = RULE_SET_OF[quickCareer];
    // Without a host override the console calls from the football desk's sheets (the staff's draft, as edited).
    setCareer(startCareerSeason(leagueContent, { level: quickCareer, ruleSetId, seasonYear: 2026, seedHex: randomSeedHex(), seat: { key: firstTeamKey(leagueContent, quickCareer) } },
      { ...(consoleConfig ? { consoleConfig: (gameId: string) => consoleConfig(ruleSetId, gameId) } : {}), resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings, ...(weekPool ? { pool: weekPool } : {}) }));
  }, [quickCareer, leagueContent, consoleConfig, career, weekPool]);
  const [saves, setSaves] = useState<{ name: string; sizeBytes: number }[] | null>(null);
  const [svc, setSvc] = useState<WorldService | null>(null);
  const [summary, setSummary] = useState<WorldSummaryModel | null>(null);
  const [seed, setSeed] = useState(randomSeedHex());
  const [name, setName] = useState('career-1');
  const [msg, setMsg] = useState('');
  const [gate, setGate] = useState<Gate>({ state: 'idle' });

  const refresh = useCallback(async () => setSaves(await platform.listSaves()), [platform]);
  useEffect(() => { void refresh(); }, [refresh]);
  // The phase 0 screen is the title screen for menu music (off unless the user turned it on).
  useEffect(() => { soundStage?.setPlace({ hub: 'title', inGame: false, offseason: false }); }, [soundStage]);

  const open = async (s: WorldService) => { setSvc(s); setSummary(s.worldSummary()); await refresh(); };

  const newCareer = async () => {
    setMsg('');
    try { await open(await WorldService.newCareer(platform, { saveName: name, masterSeedHex: seed.padStart(16, '0'), startSeasonYear: 2026 })); }
    catch (e) { setMsg((e as Error).message); }
  };
  // The open career save: the season is written into it after every step (week, results, seat outcomes).
  const careerSave = useRef<WorldService | null>(null);
  const [saveError, setSaveError] = useState('');
  const writes = useRef<Promise<void>>(Promise.resolve());
  const saveDesk = (s: WorldService, desk: CareerDeskSave) => {
    const json = JSON.stringify(desk);
    writes.current = writes.current.then(() => s.saveDesk(json)).then(() => setSaveError(''), (e: unknown) => setSaveError(`The playbook and call sheets could not be saved: ${(e as Error).message}`));
  };
  // The seat's film room (P5.4.1): its new games and the film work go into the save after a step or a film edit.
  const saveFilm = (s: WorldService, film: weekLoop.SeatFilmRoom, seasonYear: number) => {
    writes.current = writes.current.then(() => s.saveFilm(film, seasonYear)).then(() => setSaveError(''), (e: unknown) => setSaveError(`The film could not be saved: ${(e as Error).message}`));
  };
  // The career year's live world goes into the save after each step. A write already waiting to start takes the
  // newest state when it runs, so a run of quick steps (byes) makes one write, not one per step.
  const yearQueued = useRef(false);
  const saveYear = (s: WorldService, y: play.CareerYear) => {
    if (yearQueued.current) return;
    yearQueued.current = true;
    writes.current = writes.current.then(() => { yearQueued.current = false; return s.saveCareerYear(y, { worldHash: false }); })
      .then(() => setSaveError(''), (e: unknown) => setSaveError(`The career could not be saved: ${(e as Error).message}`));
    saveCatalogue(s, y);
  };
  // The save's league film catalogue: every world game played since the last write (play/film-catalogue.ts). At the
  // season's end its weeks merge into one part.
  const saveCatalogue = (s: WorldService, y: play.CareerYear, closeSeason?: number) => {
    writes.current = writes.current.then(() => s.saveCatalogue(y.takeFilm(), closeSeason))
      .then(() => setSaveError(''), (e: unknown) => setSaveError(`The league film could not be saved: ${(e as Error).message}`));
  };
  // The career root: the career year (the live world and the seat's season in it), on the office and the console.
  // Each season's port is built from the year; the offseason runs the world's season point and builds the next one.
  const openYear = (y: play.CareerYear, userPersonId: number | null, save: WorldService | null, restoreDesk?: CareerDeskSave, film?: weekLoop.SeatFilmRoom) => {
    if (!leagueContent) { setMsg('This build has no league content, so the career cannot open.'); return; }
    const ruleSetId = y.ruleSetId;
    const offseason = async (desk: CareerDeskSave, onProgress?: (p: play.WeekProgress) => void, room?: weekLoop.SeatFilmRoom) => {
      // Let the office draw the running line before the season point holds the thread. The world's last weeks
      // play their games in the worker pool; the season point itself (development, the draft, signings) runs here.
      await new Promise((r) => setTimeout(r, 0));
      const closing = y.season.options.seasonYear;
      if (weekPool) await y.runOffseasonIn(weekPool, onProgress); else y.runOffseason();
      if (save) { saveCatalogue(save, y, closing); saveYear(save, y); saveDesk(save, desk); if (room) saveFilm(save, room, y.season.options.seasonYear); await writes.current; }
      openYear(y, userPersonId, save, desk, room);
    };
    careerSave.current = save;
    setCareer(startCareerSeason(leagueContent, {
      level: y.level, ruleSetId, seasonYear: y.season.options.seasonYear, seedHex: y.season.options.seedHex, seat: { world: y.world, teamId: y.seatTeamId },
      live: { world: y.world, userPersonId }, year: y, ...(restoreDesk ? { restoreDesk } : {}), ...(film ? { film } : {}),
    }, {
      ...(consoleConfig ? { consoleConfig: (gameId: string) => consoleConfig(ruleSetId, gameId) } : {}), resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings,
      ...(weekPool ? { pool: weekPool } : {}), onOffseason: offseason,
      // His first job moved the season to his new team: the year opens again there (a fresh desk for a new staff's book).
      onSeatMoved: () => { if (save) saveYear(save, y); openYear(y, userPersonId, save); },
      ...(save ? { filmCatalogue: save.filmCatalogue(), onSeasonChange: () => saveYear(save, y), onDeskChange: (d: CareerDeskSave) => saveDesk(save, d), onFilmChange: (f: weekLoop.SeatFilmRoom, year: number) => saveFilm(save, f, year) } : {}),
    }));
  };
  /** A new career (or a save from before the career year): the year starts on the new game's world. */
  const enterCareer = (start: newgame.CareerStart, world: newgame.StartedWorld, save: WorldService | null, restore?: play.SeasonPlaySave, restoreDesk?: CareerDeskSave) => {
    if (!leagueContent) { setMsg('This build has no league content, so the career cannot open.'); return; }
    try {
      const y = play.CareerYear.start({ world, content: leagueContent, seatTeamId: start.seatTeamId, ...(restore ? { restoreSeason: restore } : {}) });
      openYear(y, start.coach.personId, save, restoreDesk);
      if (save) saveYear(save, y);
    } catch (e) { setMsg((e as Error).message); }
  };
  const startFromNewGame = async (start: newgame.CareerStart, world: newgame.StartedWorld) => {
    if (newGame?.onStart) { newGame.onStart(start, world); return; }
    setMsg('');
    // The career save: its header holds the recipe the start is rebuilt from on load (the history and
    // the coach are pure functions of it). A taken name moves to the next free one.
    const saveName = freeSaveName(start.saveName, (await platform.listSaves()).map((x) => x.name));
    const who = `${start.coach.name.first} ${start.coach.name.last}`;
    let s: WorldService;
    try {
      s = await WorldService.newCareer(platform, {
        saveName, masterSeedHex: start.seedHex, startSeasonYear: start.careerStartYear,
        career: { recipeJson: JSON.stringify(start.recipe), userPersonId: start.coach.personId, userJob: start.seatKind === 'entry' ? 'entry' : start.coach.start, summary: `${who}, ${start.seatTeamName}, ${start.careerStartYear}` },
      });
    } catch (e) { setMsg(`The career could not be saved: ${(e as Error).message}`); return; }
    // The chosen history's games go into the save's film catalogue once, a part per season.
    const historyFilm = start.historyFilm ?? [];
    if (historyFilm.length) writes.current = writes.current.then(() => s.saveHistoryFilm(historyFilm)).then(() => setSaveError(''), (e: unknown) => setSaveError(`The history's film could not be saved: ${(e as Error).message}`));
    await refresh();
    const { historyFilm: _film, ...kept } = start;
    enterCareer({ ...kept, saveName }, world, s);
  };
  const load = async (n: string) => {
    setMsg('');
    try {
      if (svc) { await svc.close(); setSvc(null); setSummary(null); }
      const s = await WorldService.load(platform, n);
      const recipe = s.careerRecipeJson();
      if (recipe === null) {
        if (devPanels) { await open(s); return; }
        await s.close();
        setMsg(`${n} is a phase 0 developer world, not a career. Open the page with ?dev=1 to look at it.`);
        return;
      }
      const deskJson = await s.loadDesk();
      const desk = deskJson === null ? undefined : JSON.parse(deskJson) as CareerDeskSave;
      // A save with its live world: the career year comes straight back, no replay. The parts are checked by their
      // stored length and checksum; the whole-world hash would add most of the load time on a big career.
      if (leagueContent && (await s.liveWorldMeta()) !== null) {
        setMsg(`Opening ${n}.`);
        const y = await s.loadCareerYear({ content: leagueContent }, { worldCheck: false });
        const film = (await s.loadFilm()) ?? undefined;
        if (y) { setMsg(''); openYear(y, s.careerUserPersonId(), s, desk, film); return; }
      }
      if (!newGame) { await s.close(); setMsg('This build has no new-game service, so a career save cannot be rebuilt.'); return; }
      const seasonJson = await s.loadSeason();
      // Rebuild the start from the recipe: the world's past is played again, then the coach is created.
      const r = JSON.parse(recipe) as newgame.CareerRecipe;
      setMsg(`Opening ${n}: playing the world's past again.`);
      await newGame.client.run(r.choice, r.rerun, (p) => setMsg(`Opening ${n}: season ${p.seasonYear}, ${p.done} of ${p.of} seasons played.`));
      const out = await newGame.client.start(r.choices, n);
      if (!out.ok) { await s.close(); setMsg(`${n} could not be rebuilt: ${out.problems.map((p) => p.key).join(', ')}`); return; }
      // Never open a different world under this career's name.
      const mismatch = newgame.rebuildMismatch(r, out.start);
      if (mismatch !== null) { await s.close(); setMsg(`${n} could not be rebuilt: ${mismatch}.`); return; }
      setMsg('');
      // The season goes on from where it was saved (week, results, the seat's games); none saved: a fresh season.
      // The coach's playbook, plans, call sheets and drawn plays come back with it.
      enterCareer(out.start, out.world, s, seasonJson === null ? undefined : JSON.parse(seasonJson) as play.SeasonPlaySave, desk);
    } catch (e) { setMsg((e as Error).message); }
  };
  const advance = async () => {
    if (!svc) return;
    const r = await svc.run('AdvanceDay', { days: 1 });
    if (!r.ok) setMsg(r.reason);
    setSummary(svc.worldSummary());
  };
  const check = async () => {
    if (!svc) return;
    const v = await svc.verify();
    setMsg(v.ok ? `Save check passed: ${v.commands} commands replayed to state ${v.replayedHash}.` : `Save check failed: ${v.problems.join('; ')}`);
  };
  const runGate = () => {
    setGate({ state: 'running' });
    setTimeout(() => {
      const t0 = performance.now();
      const r = runGolden(goldenInputs());
      const c = compareGolden(r, golden);
      setGate({ state: 'done', ok: c.ok, digest: r.digest, mismatches: c.mismatches, seconds: Math.round((performance.now() - t0) / 100) / 10 });
    }, 30);
  };

  const s = summary?.data;
  if (career) return (<>
    {saveError && <p role="alert" style={{ ...box, margin: 8, borderColor: 'var(--accent)' }}>{saveError}</p>}
    <CareerRoot port={career} soundStage={soundStage} settings={settingsStore} />
  </>);
  const display = { ...DEFAULT_DISPLAY, theme: 'classic' as const, ...(settingsStore ? shellDisplayOf(settingsStore.all()) : {}) };
  return (
    <div className="gm-app gm-title" style={rootStyle(display)} data-reduced-motion={display.reducedMotion}>
    <style>{APP_CSS}{TITLE_CSS}{STEPS_CSS}</style>
    <header className="gm-title-band">
      <div className="gm-title-mark"><span className="gm-title-ball" aria-hidden="true" /><h1>Gridiron Manager</h1></div>
      <p className="gm-title-tag">A head coach's life, from the first meeting to the last whistle</p>
    </header>
    <main className="gm-title-main">
      {devPanels && <p style={{ color: 'var(--muted)' }}>Phase 0 build: an empty world, saves, and the determinism check. Platform: {platform.kind}. Engine {VERSIONS.engine}, save format {VERSIONS.saveFormat}.</p>}

      {!svc && newGame && saves && (
        <NewGameFlow client={newGame.client} careerStartYear={newGame.careerStartYear} randomSeedHex={randomSeedHex} onStart={(s, w) => void startFromNewGame(s, w)}
          initialSaveName={freeSaveName('career-1', saves.map((x) => x.name))} {...(newGame.now ? { now: newGame.now } : {})} />
      )}
      {!svc && (
        <section style={box} aria-label="Careers">
          {devPanels && (<>
            <h2 style={{ fontSize: 17 }}>{newGame ? 'Empty world (phase 0 developer check)' : 'New career'}</h2>
            <label>Save name <input value={name} onChange={(e) => setName(e.target.value.replace(/[^\w-]/g, ''))} /></label>{' '}
            <label>World seed <input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^0-9a-f]/gi, '').slice(0, 16).toLowerCase())} style={{ fontFamily: 'monospace' }} /></label>{' '}
            <button onClick={newCareer} disabled={!name || !seed}>Start</button>
          </>)}
          <h2 style={{ fontSize: 17, marginTop: devPanels ? 20 : 0 }}>Load</h2>
          {!saves || saves.length === 0 ? <p>No saves yet.</p> : (
            <ul>{saves.map((x) => <li key={x.name}><button onClick={() => load(x.name)}>{x.name}</button> <small>{Math.round(x.sizeBytes / 1024)} KB</small></li>)}</ul>
          )}
        </section>
      )}

      {devPanels && svc && s && (
        <section style={box} aria-label="World">
          <h2 style={{ fontSize: 17 }}>World: {svc.saveName}</h2>
          <p>Season {s.calendar.seasonYear}, day {s.calendar.dayIndex}. Seed <code>{s.masterSeedHex}</code>. State hash <code>{s.stateHash}</code>.</p>
          <table style={{ borderCollapse: 'collapse' }}>
            <thead><tr><th align="left">Competition</th><th align="left">Level</th><th align="left">Rule set</th><th align="right">Teams</th></tr></thead>
            <tbody>{s.competitions.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.level}</td><td><code>{c.ruleSetId}</code></td><td align="right">{c.teamCount}</td></tr>)}</tbody>
          </table>
          <p>People: {s.peopleCount}. Teams, people and schedules arrive in later phases.</p>
          <button onClick={advance}>Advance one day</button>{' '}
          <button onClick={check}>Check save (replay the log)</button>{' '}
          <button onClick={async () => { await svc.close(); setSvc(null); setSummary(null); await refresh(); }}>Close</button>
        </section>
      )}

      {msg && <p role="status" style={{ ...box, borderColor: 'var(--accent)' }}>{msg}</p>}

      {devPanels && <section style={box} aria-label="Determinism check">
        <h2 style={{ fontSize: 17 }}>Determinism check</h2>
        <p style={{ color: 'var(--muted)' }}>Runs the golden-seed set (200 plays, 20 games and a season per rule set, plus the math and stream files) and compares every hash with the committed golden file.</p>
        <button onClick={runGate} disabled={gate.state === 'running'}>{gate.state === 'running' ? 'Running…' : 'Run determinism check'}</button>
        {gate.state === 'done' && (
          <p data-testid="gate-result">{gate.ok ? 'PASS' : 'FAIL'}: digest <code>{gate.digest}</code>, golden <code>{golden.digest}</code>, {gate.seconds}s{gate.mismatches.length ? `. Mismatches: ${gate.mismatches.join('; ')}` : ''}</p>
        )}
      </section>}
      <SoundStageCaptions stage={soundStage} />
    </main>
    </div>
  );
}
