// The user's hiring desk over the running save (people.hiring; S6.4.1, O4.3.1, Marlon 2026-11-26 14:27).
// The world stages each open chair under him (world turnover `userStaffOf`): referrals, shortlist and the
// interviews, with no offer made. This host shows one chair at a time on the hiring screen, keeps his marks
// and passes in the save, and sends his offer or hand-off to the world as a command (`actOnStaffSeat`), which
// the next pass applies. Names and chairs shown are the public ones; no fit score, belief or craft is read.
import { positions } from '@gm/career';
import { turnover, type loop } from '@gm/world';
import { applyHireAction, buildHireView, candidatesFrom, NEW_HIRE, type ActResult, type HireAction, type HireState, type HireView, type UiOpening } from './model.ts';

type LiveWorld = loop.LiveWorld;

/** Save key of his marks and passes, by chair (his own read of each candidate; never a score of ours). */
export const HIRING_KEY = 'career.hiring';

type Marks = Readonly<Record<string, Pick<HireState, 'marks' | 'passed'>>>;

export interface HiringChair { readonly seatId: number; readonly title: string; readonly status: turnover.StaffSearchSeat['status']; readonly waiting: boolean }

export interface HiringHost {
  /** Open searches on his staff, highest chair first. */
  chairs(): readonly HiringChair[];
  /** The chair the screen shows: the one picked, else the first still open. */
  view(seatId?: number): HireView | null;
  act(a: HireAction, seatId?: number): ActResult<HireState>;
}

export interface HiringHostOptions { readonly catalogue?: positions.Catalogue }

export function hiringHost(world: LiveWorld, opts: HiringHostOptions = {}): HiringHost {
  const cat = opts.catalogue ?? positions.CATALOGUE;
  const personName = (id: number): string => { const p = world.people.get(id); return p?.name ? `${p.name.first} ${p.name.last}` : ''; };
  const teamName = (id: number): string => world.teams.find((t) => t.id === id)?.identity?.name ?? '';
  const titleOf = (catalogueId: string): string => (cat.jobs.some((r) => r.id === catalogueId) ? cat.job(catalogueId).title : '');
  /** The public line on a candidate: the chair he holds now, or that he is between jobs. */
  const recordOf = (id: number): string => {
    const j = [...world.jobs.values()].filter((x) => x.holderPersonId === id).sort((a, b) => b.rung - a.rung || a.id - b.id)[0];
    return j ? [titleOf(j.catalogueId), teamName(j.teamId)].filter((x) => x !== '').join(', ') : '';
  };
  const marksOf = (): Marks => (world.systemState.get(HIRING_KEY) as Marks | undefined) ?? {};
  const rows = (): readonly turnover.StaffSearchSeat[] => {
    const all = turnover.userStaffOf(world).seats;
    const rung = (r: turnover.StaffSearchSeat): number => world.jobs.get(r.seatId)?.rung ?? 0;
    return [...all].sort((a, b) => rung(b) - rung(a) || a.seatId - b.seatId);
  };
  const pick = (seatId?: number): turnover.StaffSearchSeat | null => {
    const rs = rows();
    return (seatId === undefined ? rs.find((r) => r.status === 'open') ?? rs[0] : rs.find((r) => r.seatId === seatId)) ?? null;
  };
  const stateOf = (r: turnover.StaffSearchSeat): HireState => {
    const own = marksOf()[String(r.seatId)] ?? NEW_HIRE;
    const offered = r.pending?.kind === 'offer' ? r.pending.personId : r.status === 'filled' ? r.hired : null;
    // A candidate who turned him down is out of this search.
    const passed = [...new Set([...own.passed, ...r.declined])];
    return { marks: own.marks, passed, offered, delegated: r.status === 'delegated' || r.pending?.kind === 'delegate' };
  };
  const inputOf = (r: turnover.StaffSearchSeat) => {
    const job = world.jobs.get(r.seatId);
    const opening: UiOpening = {
      title: job ? titleOf(job.catalogueId) : '', team: teamName(r.teamId), date: String(r.season),
      group: r.opening.group,
    };
    const refs = new Map(r.referrals.map((x) => [x.personId, x.referrals]));
    const candidates = candidatesFrom(r.outcome, (id) => ({
      name: personName(id), record: recordOf(id),
      referrals: (refs.get(id) ?? []).map((x) => ({ name: personName(x.refereeId), regard: x.regard, tieToYou: x.tieToHirer })),
    }));
    return { opening, slate: r.outcome.slate, candidates, delegateTo: r.delegateTo === null ? null : personName(r.delegateTo), recommend: r.role === 'panel' };
  };
  return {
    chairs: () => rows().map((r) => ({ seatId: r.seatId, title: titleOf(world.jobs.get(r.seatId)?.catalogueId ?? ''), status: r.status, waiting: r.pending !== null })),
    view: (seatId) => {
      const r = pick(seatId);
      if (!r) return null;
      return buildHireView({ ...inputOf(r), state: stateOf(r), answer: r.status === 'filled' ? 'accepted' : null });
    },
    act: (a, seatId) => {
      const r = pick(seatId);
      if (!r) return { ok: false, key: 'hiring.no_search' };
      const s0 = stateOf(r);
      const res = applyHireAction(inputOf(r), s0, a);
      if (!res.ok) return res;
      if (a.kind === 'offer' || a.kind === 'delegate') {
        const w = turnover.actOnStaffSeat(world, r.seatId, a.kind === 'offer' ? { kind: 'offer', personId: a.personId } : { kind: 'delegate' });
        if (!w.ok) return w;
      } else {
        world.systemState.set(HIRING_KEY, { ...marksOf(), [String(r.seatId)]: { marks: res.state.marks, passed: res.state.passed.filter((p) => !r.declined.includes(p)) } });
      }
      return res;
    },
  };
}
