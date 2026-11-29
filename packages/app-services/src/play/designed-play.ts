// A play drawn in the play designer (G-90, football-lang `designer.PlayDraft`) in the content's own play form
// (football-content `starter.PlayDef`), so the call sheet, the console, the staff and the tick engine's content
// port read it exactly as they read a shipped play. Marlon's ask (2026-11-26): plays he draws, before or during a
// game, go on the call sheet and are called in games.
//
// The content's form is authored with lateral values positive to the offense's right, the same axes the designer
// draws in, so spots and paths copy across unchanged. What the draft leaves open is filled here; every filled
// value is an Assumption (A5.2.1), listed in DESIGNED_PLAY_PROVISIONAL and kept to what the shipped content does:
// - the designer's behaviour names become the engine's J4.2.1 names (DESIGNER_TO_ENGINE);
// - a slot drawn with no when-clauses gets the shipped content's plain rule for its job: a pass blocker sets until
//   the ball is thrown, a run blocker blocks the man on him or climbs, a receiver who blocks stalks the man over
//   him, a puller pulls at the snap, the carrier runs his track on the run read;
// - the quarterback's play comes from the draft's kind and drop: a run is a handoff to the play side, play action
//   and a bootleg are the content's own actions, everything else is a dropback; the drop steps and the gun give
//   the content's drop words; his read order is the draft's progression;
// - the handoff goes to the R slot, as in the content: a carrier drawn in another back's slot trades letters with
//   R; a run drawn with no carrier gives the ball to the first back;
// - content plays are drawn to the right and mirrored by rule (G1.4.2): a run drawn to the left is stored mirrored
//   to the right and called to the left by default (`calledRunDirection`).
import { starter } from '@gm/football-content';
import { designer } from '@gm/football-lang';
import type { OffensePlayKind } from '@gm/schema';

type Draft = designer.PlayDraft;
type Slot = starter.Slot;
type Pt = starter.Pt;
type Clause = NonNullable<Slot['rules']>[number];

/** A designed play in the content's form, with the side the call names by default. */
export interface DesignedPlayDef extends starter.PlayDef {
  /** The run side the call names when the coach does not change it (a play drawn to the left is called left). */
  readonly calledRunDirection: 'left' | 'middle' | 'right' | null;
  /** The playbook id the call names (`design:<draft id>`); `id` adds the version, so a republished play is a new object. */
  readonly contentId: string;
  readonly version: number;
}

export const DESIGNED_PLAY_PROVISIONAL: readonly string[] = [
  'designer behaviour names map to the engine names: route, release, option route and screen release are routes; pass and chip blocks are pass sets; run, lead and plain blocks are run blocks; pull is a pull; carry is the ball carrier; stand is no job',
  'a slot drawn without when-clauses gets the shipped content\'s plain rule for its job (set until the throw; block the man on me or climb; stalk; pull at the snap; run the track on the run read)',
  'the quarterback\'s action comes from the play kind: run and draw hand off to the play side, play action and bootleg use the content actions, a quarterback run is a zone read keep, the rest drop back',
  'drop words: 1 step = one step from the gun; 3 = three-step (from the gun when in the gun); 5 = five-step; 7 = seven-step',
  'the handoff goes to the R slot as in the content: a carrier in another back\'s slot trades letters with R, and a run with no carrier drawn gives the ball to the first back',
  'a run drawn to the left is stored mirrored to the right (content plays are drawn right) and called left by default',
];

/** Designer behaviour (G1.3, football-lang validate.ts sets) to the engine's J4.2.1 behaviour. */
export const DESIGNER_TO_ENGINE: Readonly<Record<string, string>> = {
  route: 'route', release: 'route', option_route: 'route', screen_release: 'route',
  pass_block: 'passSet', chip_block: 'passSet',
  run_block: 'runBlock', block: 'runBlock', lead_block: 'runBlock',
  pull: 'pull', carry: 'ballCarrier', stand: 'none',
};

const LINE = new Set(['LT', 'LG', 'C', 'RG', 'RT']);
const BACKS = ['R', 'F', 'H'];
const RUN_KINDS: ReadonlySet<OffensePlayKind> = new Set(['run', 'draw']);

const test = (name: string, args: Record<string, string | number | boolean> = {}) => ({ op: 'test' as const, name, args });
const not = (of: ReturnType<typeof test>) => ({ op: 'not' as const, of });
const act = (name: string, args: Record<string, string | number | boolean> = {}) => ({ name, args });
const clause = (text: string, when: Clause['when'], then: Clause['then']): Clause => ({ when, then, text });

const swapSide = (v: string | number | boolean): string | number | boolean => (v === 'right' ? 'left' : v === 'left' ? 'right' : v);

/** The drawn play run the other way (G1.4.2): every lateral value and left or right word swapped. */
function mirrorDraft(d: Draft): Draft {
  const pt = (p: designer.DrawnPoint): designer.DrawnPoint => ({ ...p, at: [p.at[0], -p.at[1]] });
  const params = (o: Readonly<Record<string, string | number | boolean>>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, swapSide(v)]));
  return {
    ...d,
    runDirection: d.runDirection === 'left' ? 'right' : d.runDirection === 'right' ? 'left' : d.runDirection,
    slots: d.slots.map((s) => ({ ...s, at: [s.at[0], -s.at[1]] as const, assignment: { ...s.assignment, params: params(s.assignment.params), path: s.assignment.path.map(pt) } })),
    presnap: d.presnap.map((st) => (st.kind === 'shift'
      ? { ...st, moves: st.moves.map((m) => ({ ...m, to: [m.to[0], -m.to[1]] as const })) }
      : { ...st, path: st.path.map(pt), speed: st.speed ? [st.speed[0], -st.speed[1]] as const : null })),
  };
}

const toPt = (p: designer.DrawnPoint): Pt => ({ px: p.at[0], py: p.at[1], kind: p.kind, ...(p.landmark ? { landmark: p.landmark } : {}) });

function dropWord(steps: number, shotgun: boolean): string {
  if (steps <= 1) return 'oneStepFromGun';
  if (steps <= 3) return shotgun ? 'threeStepFromGun' : 'threeStep';
  if (steps <= 5) return shotgun ? 'fiveStepFromGun' : 'fiveStep';
  return 'sevenStep';
}

/** The quarterback's content params from the draft's kind and drop (tick-content `qbPlayOf` reads these). */
function qbParams(d: Draft, side: 'left' | 'right' | 'middle'): Record<string, string | number | boolean> {
  const drop = dropWord(d.qb.dropSteps, d.shotgun);
  switch (d.kind) {
    case 'run': case 'draw': return { action: 'handoff', side, exchange: d.shotgun ? 'gun' : 'underCenter' };
    case 'qb_run': return { action: 'zoneRead', man: 'nearestRusher', give: side === 'left' ? 'left' : 'right', keep: side === 'left' ? 'right' : 'left' };
    case 'rpo': return { action: 'rpo', side, drop };
    case 'play_action': return { action: 'playAction', drop };
    case 'movement_pass': return { action: 'boot', side: side === 'left' ? 'left' : 'right', roll: 'full' };
    case 'kneel': return { action: 'kneel' };
    case 'spike': return { action: 'spike' };
    default: return { action: 'dropback', drop };
  }
}

/** The plain rule the shipped content gives a job, for a slot drawn without when-clauses. */
function plainRules(engine: string, role: string, params: Record<string, string | number | boolean>): Clause[] {
  switch (engine) {
    case 'passSet': return [clause('Block the rusher on me until the ball is thrown', not(test('ballThrown')), [act('passSet', { type: String(params['type'] ?? 'full') })])];
    case 'runBlock':
      if (LINE.has(role) || params['scheme'] !== 'stalk') {
        return [clause('Covered: block the man on me', test('defenderOn', { where: 'me' }), [act('block', { target: 'nearestDefender', type: 'base' })]),
          clause('Uncovered: climb to the linebacker', not(test('defenderOn', { where: 'me' })), [act('climb')])];
      }
      return [clause('Stalk block the man over me', test('cushion', { target: 'nearestDefender', lt: 8 }), [act('block', { target: 'nearestDefender', type: 'base' })])];
    case 'pull': return [clause('Pull at the snap and block the first man who shows', test('timeGt', { s: 0.1 }), [act('pull', { type: String(params['type'] ?? 'lead') })])];
    case 'ballCarrier': return [clause('Run the drawn track; cut on the run read', test('read', { kind: 'run', dir: 'any' }), [act('runPath')])];
    default: return [];
  }
}

/** The job's default params where the draft gave none (the shipped content's names). */
function engineParams(engine: string, behavior: string, role: string, drawn: Readonly<Record<string, string | number | boolean>>, side: 'left' | 'right' | 'middle'): Record<string, string | number | boolean> {
  const p: Record<string, string | number | boolean> = { ...drawn };
  if (engine === 'passSet' && p['type'] === undefined) p['type'] = LINE.has(role) ? 'full' : 'back';
  if (behavior === 'chip_block' && p['chip'] === undefined) p['chip'] = true;
  if (engine === 'runBlock' && p['scheme'] === undefined) p['scheme'] = behavior === 'lead_block' ? 'lead' : LINE.has(role) || role === 'Y' || role === 'U' ? 'drawn' : 'stalk';
  if (engine === 'runBlock' && p['side'] === undefined && side !== 'middle') p['side'] = side;
  if (engine === 'route' && behavior === 'screen_release' && p['screen'] === undefined) p['screen'] = true;
  return p;
}

/**
 * The draft in the content's play form. `contentId` is the playbook id (`design:<draft id>`); the play's own id
 * carries the version, so the content port never reuses an older version's assignments.
 */
export function designedPlayDef(draft: Draft, contentId: string, version = draft.version): DesignedPlayDef {
  const calledRunDirection = draft.runDirection;
  const d = draft.runDirection === 'left' ? mirrorDraft(draft) : draft;
  const side: 'left' | 'right' | 'middle' = d.runDirection === 'left' ? 'left' : d.runDirection === 'right' ? 'right' : 'middle';
  const run = RUN_KINDS.has(d.kind);
  // The handoff goes to R (tick-content `qbPlayOf`): the drawn carrier, or the first back on a run with none drawn.
  const carrier = d.slots.find((s) => s.role !== 'Q' && s.assignment.behavior === 'carry')
    ?? (run ? d.slots.find((s) => BACKS.includes(s.role) && !s.onLine) : undefined);
  const roleOf = (role: string): string => {
    if (!carrier || carrier.role === 'R') return role;
    if (role === carrier.role) return 'R';
    return role === 'R' ? carrier.role : role;
  };
  const snap = designer.snapSpots(d);
  const motionOf = new Map(d.presnap.flatMap((st) => (st.kind === 'motion' ? [[st.role, st.path.map(toPt)] as const] : [])));
  const progression = d.qb.progression.map((p) => `role:${roleOf(p.role)}`);

  const slots: Slot[] = d.slots.map((s) => {
    const a = s.assignment;
    const role = roleOf(s.role);
    const motion = motionOf.get(s.role);
    const at = motion ? s.at : snap.get(s.role)?.at ?? s.at;
    const onLine = motion ? s.onLine : snap.get(s.role)?.onLine ?? s.onLine;
    const base = {
      role, at: [at[0], at[1]] as const, onLine, stance: s.stance, concept: a.concept || contentId, load: a.load || 1,
      ...(motion ? { motion } : {}), ...(a.technique && Object.keys(a.technique).length ? { technique: a.technique } : {}), ...(a.calls.length ? { calls: a.calls } : {}),
    };
    if (s.role === 'Q') {
      return { ...base, behavior: 'quarterback', params: qbParams(d, side), keys: progression, gaze: progression.length ? 'key' : 'ball' };
    }
    const behavior = s === carrier ? 'carry' : a.behavior;
    const engine = DESIGNER_TO_ENGINE[behavior] ?? 'none';
    const params = engineParams(engine, behavior, s.role, a.params, side);
    const drawnRules: Clause[] = a.rules.map((c) => ({ when: c.when, ...(c.guard ? { guard: c.guard } : {}), then: c.then, text: c.text }));
    const rules = drawnRules.length ? drawnRules : plainRules(engine, s.role, params);
    const isRoute = engine === 'route';
    const keys = a.keys.length ? a.keys : isRoute ? ['qb'] : [];
    const gaze = a.gaze && a.gaze !== 'default' ? a.gaze : isRoute ? 'quarterback' : 'key';
    return { ...base, behavior: engine, params, path: a.path.map(toPt), rules, keys, gaze };
  });

  const name = [d.name.formation, d.name.strength, d.name.motion, d.name.concept, ...d.name.tags].filter(Boolean).join(' ') || `Designed play ${draft.id}`;
  return {
    id: `${contentId}@v${version}`, contentId, version, name, kind: d.kind, personnel: d.personnel,
    formationId: d.formation.id ?? `${contentId}:formation`, shotgun: d.shotgun,
    runDirection: run || d.kind === 'qb_run' || d.kind === 'rpo' ? (d.runDirection ?? 'middle') : d.runDirection,
    intent: d.intent.role, slots,
    coachingPoints: Object.values(d.coachingPoints).filter(Boolean),
    basis: [{ claim: 'Drawn by the coach in the play designer; the engine fills what the drawing leaves open (designed-play.ts)', status: 'Assumption', sources: [] }],
    drawnTo: 'right', calledRunDirection,
  };
}
