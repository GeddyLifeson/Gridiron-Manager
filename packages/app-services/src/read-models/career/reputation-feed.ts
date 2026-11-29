// The user's reputation record (E5.1) folded from what happened to him in the world, for the career screen's
// reputation panel. The record is derived and never stored (E5.1.1 rule 3): the fold replays on each build.
//
// The world's own log carries few of the E5.2 event types, so this feed turns his job-security record into the
// table's events, each pointing at a real event in the save (E5.1.2 acceptance):
//   - each season he finished in a chair (turnover `seasons`): `season_finished` with signed `bands` against the
//     public expectation (E4.1.1 rule 5 band cuts by win share, E5.1.2 rule 6), one `postseason_game` won per
//     postseason win and `championship_won` for a title. They point at the world's `team_season_finished` row.
//   - his firings from the world log (`coach_fired`, `staff_fired`): reason `results` (E5.2.3 "fired for results").
// He is the subject at his own rung, so E5.7.1 caps how far an assistant's name carries.
//
// Assumptions (flagged): RF-1 the expectation is the public's pregame win chances summed over the season, not an
// owner's E4.1.1 number (no owner expectation is kept off-screen yet). RF-2 every world firing of him reads as
// for results (the world records no other reason for a coach firing). E5.2 sizes are the bible's starting values,
// all Assumptions (E5.1.2 rule 4).
import { reputation } from '@gm/career';
import type { WorldEvent } from '@gm/schema';
import { turnover, type loop } from '@gm/world';
import type { AudienceInput } from './career.ts';
import { t } from './text.ts';

/** E4.1.1 rule 5 band cut points by win share: show progress, compete, winning record, playoffs, contend. */
const BAND_CUTS = [0.35, 0.5, 0.6, 0.7] as const;
const bandIndex = (share: number): number => BAND_CUTS.filter((c) => share >= c).length;

/** Signed bands a season finished above (+) or below (-) its expectation. */
export function bandsAbove(wins: number, expectedWins: number, games: number): number {
  if (games <= 0) return 0;
  return bandIndex(wins / games) - bandIndex(expectedWins / games);
}

const TEAM_SEASON = 'team_season_finished';
const FIRINGS = new Set(['coach_fired', 'staff_fired']);

/** The E5.2 events of his career, in log order, each carrying the id of the world event it rests on. */
export function careerEvents(world: loop.LiveWorld, personId: number): WorldEvent[] {
  const rec = turnover.userSecurityOf(world);
  const finished = world.log.ofType(TEAM_SEASON);
  const out: WorldEvent[] = [];
  const base = (src: WorldEvent, type: string, payload: WorldEvent['payload']): WorldEvent => ({
    ...src, type, payload, actors: [{ personId, role: 'coach' }],
  });
  for (const s of rec.seasons ?? []) {
    const src = finished.find((e) => e.where.teamId === s.teamId && e.payload['season'] === s.season);
    if (!src) continue;
    const bands = bandsAbove(s.wins, s.expectedWins, s.games);
    if (bands !== 0) out.push(base(src, 'season_finished', { season: s.season, bands }));
    for (let i = 0; i < s.postseasonWins; i++) out.push(base(src, 'postseason_game', { season: s.season, won: true }));
    if (s.title) out.push(base(src, 'championship_won', { season: s.season }));
  }
  for (const e of world.log.forPerson(personId)) {
    if (!FIRINGS.has(e.type) || !e.actors.some((a) => a.personId === personId)) continue;
    // His rung in the chair he lost, from his exit record (E5.7.1).
    const exit = rec.exits.find((x) => x.teamId === e.where.teamId && x.seatId === e.payload['seatId'] && x.season === e.when.date.seasonYear);
    out.push(base(e, 'coach_fired', { ...e.payload, reason: 'results', ...(exit ? { rung: exit.rung } : {}) }));
  }
  return out.sort((a, b) => a.when.date.seasonYear - b.when.date.seasonYear || a.when.date.dayIndex - b.when.date.dayIndex || a.id - b.id);
}

const AUDIENCES: readonly reputation.AudienceId[] = ['players', 'peers', 'administrators_and_owners', 'media', 'fans'];

/** His standing with each audience the panel shows, with the kinds of the events that moved it most. */
export function userAudiences(world: loop.LiveWorld, personId: number): AudienceInput[] {
  const rec = turnover.userSecurityOf(world);
  const rungs = new Map<string, number>((rec.seasons ?? []).map((s) => [`${s.teamId}|${s.season}`, s.rung]));
  const events = careerEvents(world, personId);
  const rungOf = (_id: number, e: WorldEvent): number | null => {
    const s = e.payload['season'];
    const fromSeason = rungs.get(`${e.where.teamId}|${typeof s === 'number' ? s : e.when.date.seasonYear}`);
    if (fromSeason !== undefined) return fromSeason;
    const r = e.payload['rung'];
    return typeof r === 'number' ? r : null;
  };
  const state = reputation.replay(events, { rungOf });
  const year = world.date.seasonYear;
  const last = (rec.seasons ?? []).at(-1);
  const comp = last?.competitionId ?? null;
  return AUDIENCES.map((audience) => {
    const perComp = reputation.PER_COMPETITION.has(audience);
    // Fans are the fan base of his last team (E5.2.5); media the competition's.
    const key = { audience, competitionId: perComp ? comp : null, teamId: audience === 'fans' ? last?.teamId ?? null : null };
    const st = reputation.standing(state, personId, key, year);
    const k = reputation.keyOf(key);
    const kinds = [...new Set(state.log.filter((r) => r.subjectId === personId && r.key === k && r.direction !== 'none').reverse().map((r) => r.kind))].slice(0, 3);
    return { audience, regard: st.regard, known: st.known, reasons: kinds.map((x) => t(`reason.${x}`)) };
  });
}
