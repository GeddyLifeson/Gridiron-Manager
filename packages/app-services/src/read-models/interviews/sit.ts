// The user's own job applications over the running save (coach.interview; E2.3.3, E2.4.3, S6.4.1). He
// applies for a chair the world holds for him (world turnover `applyForJob`); once shortlisted he sits the
// interview here: the panel's view questions (no right answer, judged on fit) and the graded work from the
// job's own tools. His answers wait in the save (career.interview) until he submits; then they go to the
// world, which runs the search with him in the room on its next pass and writes back offered or not.
import { positions } from '@gm/career';
import { turnover, type loop } from '@gm/world';
import { applySitAction, buildSitView, NEW_SIT, sitApplicant, type ActResult, type SitAction, type SitState, type SitView, type UiOpening } from './model.ts';

type LiveWorld = loop.LiveWorld;

/** Save key of his answers in progress, by chair. */
export const SIT_KEY = 'career.interview';

export interface SitHostOptions {
  readonly catalogue?: positions.Catalogue;
  /** His graded results 0..1 by task id for one chair, from the job's own tools. Unfinished work scores 0. */
  grades?(seatId: number): Readonly<Record<string, number>>;
}

export interface SitHost {
  /** Apply for a held chair; the panel shortlists on the next pass. */
  apply(seatId: number): { readonly ok: true } | { readonly ok: false; readonly key: string };
  /** The interview the screen shows: the one he is in, else the latest answered. */
  view(): SitView | null;
  act(a: SitAction): ActResult<SitState>;
  /** Take or turn down an offer; he moves on the next pass. */
  answerOffer(accept: boolean): { readonly ok: true } | { readonly ok: false; readonly key: string };
}

const SHOWN: ReadonlySet<turnover.ApplicationStage> = new Set(['interview', 'submitted', 'offered', 'not_offered', 'accepted', 'declined']);
const RANK: Readonly<Record<string, number>> = { interview: 0, offered: 1, submitted: 2, accepted: 3, declined: 4, not_offered: 5 };

export function sitHost(world: LiveWorld, opts: SitHostOptions = {}): SitHost {
  const cat = opts.catalogue ?? positions.CATALOGUE;
  const personName = (id: number): string => { const p = world.people.get(id); return p?.name ? `${p.name.first} ${p.name.last}` : ''; };
  const teamName = (id: number): string => world.teams.find((t) => t.id === id)?.identity?.name ?? '';
  const titleOf = (catalogueId: string): string => (cat.jobs.some((r) => r.id === catalogueId) ? cat.job(catalogueId).title : '');
  const states = (): Readonly<Record<string, SitState>> => (world.systemState.get(SIT_KEY) as Record<string, SitState> | undefined) ?? {};
  const current = (): turnover.UserApplication | null => {
    const apps = turnover.userJobsOf(world).applications.filter((a) => SHOWN.has(a.stage) && a.opening !== null);
    return [...apps].sort((a, b) => (RANK[a.stage] ?? 9) - (RANK[b.stage] ?? 9) || b.season - a.season || a.seatId - b.seatId)[0] ?? null;
  };
  const stateOf = (a: turnover.UserApplication): SitState => {
    const s = states()[String(a.seatId)] ?? NEW_SIT;
    return a.stage === 'interview' ? s : { ...s, submitted: true };
  };
  const grades = (a: turnover.UserApplication): Readonly<Record<string, number>> => (a.stage === 'interview' ? opts.grades?.(a.seatId) ?? {} : a.practical);
  return {
    apply: (seatId) => turnover.applyForJob(world, seatId),
    view: () => {
      const a = current();
      if (!a || !a.opening) return null;
      const job = world.jobs.get(a.seatId);
      const opening: UiOpening = { title: job ? titleOf(job.catalogueId) : '', team: teamName(a.teamId), date: String(a.season), group: a.opening.group };
      const outcome = a.stage === 'offered' || a.stage === 'accepted' ? 'offered' : a.stage === 'not_offered' ? 'not_offered' : null;
      return buildSitView({ opening, panel: a.panel.map(personName), slate: a.slate, grades: grades(a), state: stateOf(a), outcome });
    },
    act: (x) => {
      const a = current();
      if (!a || a.stage !== 'interview') return { ok: false, key: 'interview.none' };
      const r = applySitAction(a.slate, stateOf(a), x);
      if (!r.ok) return r;
      world.systemState.set(SIT_KEY, { ...states(), [String(a.seatId)]: r.state });
      if (r.state.submitted) {
        const s = sitApplicant(r.state, grades(a));
        const w = turnover.submitInterview(world, a.seatId, s.answers, s.practical);
        if (!w.ok) return w;
      }
      return r;
    },
    answerOffer: (accept) => {
      const a = current();
      if (!a || a.stage !== 'offered') return { ok: false, key: 'apply.no_offer' };
      return turnover.answerJobOffer(world, a.seatId, accept);
    },
  };
}
