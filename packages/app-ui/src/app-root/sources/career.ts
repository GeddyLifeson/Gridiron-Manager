// Career hub sources (unstarted-work item 2d): the six coach screens and the Office assignment list fed from
// the running save through app-services' career host. The host reads the save as the coach's own observer
// (never true ratings) and gives each screen its empty view when the save holds nothing for it yet. The career
// root spreads these fields into buildRoutes through the port's route-sources hook, so this file never edits
// CareerRoot.
import type { careerScreens, interviewRoom } from '@gm/app-services';
import type { RouteSources } from '../../routes.ts';
import type { NotebookHost } from '../../screens/notebook/index.ts';
import { screenById } from '../../shell/registry.ts';
import type { ScreenProps } from '../../shell/index.ts';

/** The path of a registry screen with no route parameters, or null. */
export function screenPath(screenId: string): string | null {
  const s = screenById(screenId);
  return s && !s.route.includes(':') ? s.route : null;
}

/**
 * Route sources for the coach screens. `redraw` runs after anything that changes what a screen shows; the
 * screens here only read, so it is kept for the commands the career core adds later (CR-CS-2).
 * The assignment list mounts only while the coach holds a ladder seat (O7.2.1).
 */
export function careerSources(host: careerScreens.CareerHost, _redraw?: () => void, onIntent?: NonNullable<RouteSources['career']>['onIntent'], hunting?: () => boolean): Pick<RouteSources, 'career' | 'assignments'> {
  if (host.personId === null) return {};
  const out: { -readonly [K in 'career' | 'assignments']?: RouteSources[K] } = {
    career: {
      career: () => host.career(),
      // His first-job hunt (S2, S6) adds the wait-for-answers line; the read model itself is unchanged.
      jobMarket: () => (hunting?.() ? { ...host.jobMarket(), hunting: true } : host.jobMarket()),
      contract: () => host.contract(),
      record: () => host.record(),
      finance: () => host.finance(),
      life: () => host.life(),
      ...(onIntent ? { onIntent } : {}),
    },
  };
  const first = host.assignments();
  if (first) {
    out.assignments = {
      load: () => host.assignments() ?? first,
      onOpen: (p: ScreenProps, screenId: string) => { const path = screenPath(screenId); if (path) p.navigate(path); },
    };
  }
  return out;
}

export interface NotebookSourceOptions {
  /** Runs after an action changes the notebook, so the screen draws the new file. */
  readonly redraw?: () => void;
  /** Saves the exported text file (the shell owns files; core code writes none). */
  readonly save?: (text: string) => void;
  /** The shell's real date for the note stamp (E11.1.1); core reads no clock. */
  readonly realDate?: () => string | null;
}

/**
 * The coach's notebook (coach.notebook) over the same host: his notes kept in the save, names as he knows
 * them. Mounted by the routes integrator's `notebook` source (notebookRoutes) once the registry row lands.
 */
export function notebookSource(host: careerScreens.CareerHost, o: NotebookSourceOptions = {}): NotebookHost | null {
  if (host.personId === null) return null;
  return {
    notebook: (f) => host.notebook({
      ...(f.text ? { text: f.text } : {}), kind: f.kind, subjectType: f.subjectType, tag: f.tag, season: f.season, job: f.job,
    }),
    ledger: () => host.ledger(),
    act: (a) => {
      const r = host.notebookAct(a, o.realDate?.() ?? null);
      if (r.ok) o.redraw?.();
      return r;
    },
    exportText: () => { o.save?.(host.notebookText()); },
  };
}

/**
 * The interview screens over the world's searches: people.hiring for his own staff (he reads the candidates,
 * marks answers, passes, offers or hands a chair to the lead below him) and coach.interview for the jobs he
 * applied for (he answers the panel and hands in his work; offered, he takes or turns down the job). His acts
 * go to the world as commands and take effect on the next pass. Each screen mounts only while it has
 * something to show.
 */
export function interviewSources(hosts: { readonly hire?: interviewRoom.HiringHost | null; readonly sit?: interviewRoom.SitHost | null }, redraw?: () => void): Pick<RouteSources, 'interviews'> {
  const out: { hire?: NonNullable<RouteSources['interviews']>['hire']; sit?: NonNullable<RouteSources['interviews']>['sit'] } = {};
  const hire = hosts.hire;
  const sit = hosts.sit;
  if (hire && hire.chairs().length > 0) out.hire = { view: (seatId) => hire.view(seatId), act: (a, seatId) => { if (hire.act(a, seatId).ok) redraw?.(); }, chairs: () => hire.chairs() };
  // coach.interview always has a source: with no interview to sit it shows its empty state, not the placeholder.
  if (!sit) out.sit = { view: () => null, act: () => {}, answerOffer: () => {}, recordTask: () => {} };
  else {
    out.sit = {
      view: () => sit.view(), act: (a) => { if (sit.act(a).ok) redraw?.(); },
      answerOffer: (accept) => { if (sit.answerOffer(accept).ok) redraw?.(); },
      recordTask: (taskId, items) => { if (sit.recordTask(taskId, items).ok) redraw?.(); },
      work: (taskId) => sit.work(taskId),
      handIn: (taskId, answers) => { if (sit.handIn(taskId, answers).ok) redraw?.(); },
      nameStaff: (ids) => { if (sit.nameStaff(ids).ok) redraw?.(); },
    };
  }
  return out.hire || out.sit ? { interviews: out } : {};
}

/**
 * The job market's buttons over the world's held chairs: apply (`market.apply`, target the opening's chair) and,
 * while his first-job hunt runs, wait a week for the panels' answers (`market.wait`); and the finance screen's
 * answer to an old employer's lump-sum offer (`finance.answer_offer`, value accept or decline).
 */
export function applyIntent(
  sit: interviewRoom.SitHost | null, redraw?: () => void, hunt?: { readonly wait: () => void }, host?: careerScreens.CareerHost,
): NonNullable<NonNullable<RouteSources['career']>['onIntent']> {
  return (_p, i) => {
    if (i.command === 'market.wait') { hunt?.wait(); return; }
    if (i.command === 'market.apply' && typeof i.target === 'number' && sit) { if (sit.apply(i.target).ok) redraw?.(); return; }
    if (i.command === 'finance.answer_offer' && typeof i.target === 'string' && host && (i.value === 'accept' || i.value === 'decline')) {
      if (host.answerFinanceOffer(i.target, i.value === 'accept').ok) redraw?.();
    }
  };
}
