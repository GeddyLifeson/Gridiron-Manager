// The tick resolver (J1.6.1, J1.6.3, J1.3.1; build plan WP-23): every play stage registered with the
// tick loop in one fixed order, behind the contract `Resolver` with id `tick`.
//
// One resolver holds one set of stage modules and reuses them for every play (P6.3.1). `simulatePlay`
// is pure: it reads the input and the content port, draws only from `input.streams`, and uses only
// `input.math` and the deterministic math of this package (J13).
//
// Honesty rule: a stage module that is not plugged in is replaced by its stand-in (stand-ins.ts), the
// stand-in is named in `report.standIns`, and `mayProduceSavedResults` is false until none is left.
import {
  SLOT_COUNT, SLOTS_PER_TEAM, TICK_S, issToZ,
  type Assignment, type KickKind, type MovementParams, type ParamTable, type PlayInput, type PlayResult, type PlayTruth, type PlayerDelta,
  type Resolver, type SimPlayer, type SimTeam, type SlotInfo, type TickWorld, type TruthEvent,
} from '@gm/schema';
import { lang } from '@gm/football-lang';
import { ballParams, createBallStages } from '../ball/index.ts';
import { createContests, type Contests } from '../contest/index.ts';
import { PI } from '../dmath.ts';
import { createBoundaryWatcher, createHeldBallStage, fieldParams, playFrame } from '../field/index.ts';
import { createMovement, kinParams, movementParams } from '../kinematics/index.ts';
import { createPerception } from '../perception/index.ts';
import { NEUTRAL_MIND, createPlayerAi, type SlotPlay } from '../player-ai/index.ts';
import { createPresnapStages, planPresnap, presnapParams, snapperOf, startingAdvantage, type PresnapInput, type PresnapPlan, type PresnapStages } from '../presnap/index.ts';
import { createTickLoop, createTickWorld, createTrajectoryRecorder, type PlayStage, type TrajectoryRecorder } from '../tick/index.ts';
import { createCatchPointStage } from './catch-point.ts';
import { createFinish } from './finish.ts';
import { createKeyEvidence } from './key-evidence.ts';
import { createRouteCuts } from './route-cuts.ts';
import { fieldedUnit } from './fielded.ts';
import { createInteract } from './interact.ts';
import { createKickOp, isFreeKick } from './kick-op.ts';
import { tickResolverParams } from './params.ts';
import { checkReadChance, lookShown, validateLook } from './kick-check.ts';
import { PLUG_IDS, type KickLook, type KickLookCheck, type RunnerHooks, type PlayServices, type PlaySetup, type PlugId, type PlugStages, type StagePlug, type TickResolverOptions, type TickResolverReport } from './ports.ts';
import { standInPlug } from './stand-ins.ts';

export const TICK_RESOLVER_VERSION = '0.1.0';

export type TickResolver = Resolver & { readonly id: 'tick'; readonly report: TickResolverReport };

/** Sort rank inside one timestamp (J1.3.1): play events, then the dead ball, then dead-ball fouls. Same as the reference resolver. */
function rank(e: TruthEvent): number {
  if (e.type === 'dead_ball') return 1;
  if (e.type === 'foul_committed' && e.timing === 'dead_ball') return 2;
  return 0;
}
const AFTER_DEAD_OK = new Set<TruthEvent['type']>(['foul_committed', 'injury', 'detail']);

/**
 * Puts the play's events in J1.3.1 order once: time, then rank, then the order they were emitted.
 * A physical event dated after the whistle (a man stepping out of bounds a moment later) is not part
 * of the live play and is dropped; fouls, injuries and detail after the whistle stay.
 */
export function orderEvents(events: readonly TruthEvent[]): TruthEvent[] {
  let deadT = Infinity;
  for (const e of events) if (e.type === 'dead_ball' && e.t < deadT) deadT = e.t;
  const order: { e: TruthEvent; i: number }[] = [];
  let seenDead = false;
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.type === 'dead_ball') { if (seenDead) continue; seenDead = true; }
    else if (e.t > deadT && !AFTER_DEAD_OK.has(e.type)) continue;
    order.push({ e, i });
  }
  order.sort((a, b) => (a.e.t - b.e.t) || (rank(a.e) - rank(b.e)) || (a.i - b.i));
  return order.map((o) => o.e);
}

const PERCEPTION_RESET = { keys: [], prep: 0, dComplexityS: 0, dKnowledgeS: 0, readsKeys: false, prior: 0, aggression: 0, boxDefender: false } as const;

export function createTickResolver(options: TickResolverOptions): TickResolver {
  const supplied = options.plugs ?? [];
  for (const plug of supplied) if (!PLUG_IDS.includes(plug.id)) throw new Error(`unknown stage module ${String(plug.id)}`);
  const standIns: PlugId[] = [];
  const plugs: StagePlug[] = PLUG_IDS.map((id) => {
    const found = supplied.filter((x) => x.id === id);
    if (found.length > 1) throw new Error(`stage module ${id} was plugged in twice`);
    if (found.length === 1) return found[0]!;
    standIns.push(id);
    return standInPlug(id);
  });
  const minds = options.minds ?? null;

  // Shared instances (ports.ts `PlayServices`).
  const interact = createInteract();
  const keyEvidence = createKeyEvidence();
  const perception = createPerception({ evidence: keyEvidence.source });
  const movement = createMovement({ engagementLimit: interact.limit, slipping: interact.slipping });
  const playerAi = createPlayerAi({
    view: perception.view,
    gaze: { atBall: (slot) => perception.gazeAtBall(slot) },
    landing: (world, slot, out) => perception.landingEstimate(world, slot, out),
    call: (world, sender, listeners, call) => { perception.deliverCall(world, sender, listeners, call, callNoise[sender < SLOTS_PER_TEAM ? 0 : 1]!, callCohesion[sender]!); },
  });
  const ball = createBallStages();
  const heldBall = createHeldBallStage();
  const boundary = createBoundaryWatcher();
  const kickOp = createKickOp(perception);
  const catchPoint = createCatchPointStage(perception);
  const finish = createFinish();
  const routeCuts = createRouteCuts(movement);
  const callNoise: [number, number] = [0, 0];
  const callCohesion = new Float64Array(SLOT_COUNT);

  // Per-play state the services expose.
  let plan: PresnapPlan | null = null, presnap: PresnapStages | null = null, setup: PlaySetup | null = null, current: PlayInput | null = null;
  let contests: Contests | null = null, contestsOf: ParamTable | null = null;
  let passerNow: (() => number) | null = null, runnerHooks: RunnerHooks | null = null;
  const services: PlayServices = {
    perception, movement, playerAi, ball,
    contests: () => { if (contests === null) throw new Error('no play is being resolved'); return contests; },
    plan: () => plan,
    snap: () => (presnap === null ? null : presnap.snap()),
    setup: () => { if (setup === null) throw new Error('no play is being resolved'); return setup; },
    input: () => { if (current === null) throw new Error('no play is being resolved'); return current; },
    kickLook: () => (setup === null ? null : setup.kickLook ?? null),
    protectedPasser: () => (passerNow === null ? -1 : passerNow()),
    claimPasser: (f) => { passerNow = f; },
    kickOwner: () => kickOp.owner(),
    runner: () => runnerHooks,
    claimRunner: (hooks) => { runnerHooks = hooks; },
  };
  const built: PlugStages[] = plugs.map((plug) => plug.create(services));
  // J10.6.2 hit load has one ledger. The fouls-and-injuries module sees every hit (tackles, hits on the
  // passer, late hits, blocks) and draws its injuries from the same numbers, so when it keeps a ledger
  // that is the play's hit load. Only without one is what the other modules saw summed.
  const injuriesAt = PLUG_IDS.indexOf('foulsInjuries');
  const hitSources: readonly PlugStages[] = built[injuriesAt]!.hitLoad ? [built[injuriesAt]!] : built;

  // The pre-snap stages own the negative ticks (J1.3.2). Player AI decides from the snap on; perception
  // starts a little before it so its delayed views have history at tick 0 (J3.1.1).
  let perceptionFrom = 0;
  const gate = (inner: PlayStage, from: () => number): PlayStage => ({
    name: inner.name,
    begin(w: TickWorld): void { inner.begin?.(w); },
    run(w: TickWorld, dt: number): void { if (w.tick >= from()) inner.run(w, dt); },
  });
  const keysThenPerception: PlayStage = { name: perception.stage.name, begin(w: TickWorld): void { perception.stage.begin?.(w); }, run(w: TickWorld, dt: number): void { keyEvidence.record(w); perception.stage.run(w, dt); } };
  // What the play cost each man is read at the whistle, so film ticks after it never change a result.
  const energyAtWhistle = new Float64Array(SLOT_COUNT);
  let energyTaken = false;
  const ledger: PlayStage = {
    name: 'detect',
    begin(): void { energyTaken = false; },
    run(w: TickWorld): void {
      if (energyTaken || w.deadAtTick === null) return;
      energyTaken = true;
      for (let s = 0; s < SLOT_COUNT; s++) energyAtWhistle[s] = movement.energyCost(s);
    },
  };
  // MODULE_ORDER, spelled out. The loop groups by stage name and keeps this order inside each name.
  const fixedStages: readonly PlayStage[] = [
    gate(keysThenPerception, () => perceptionFrom), gate(playerAi.stage, () => 0), routeCuts.stage, movement.stage, heldBall,
    ball.move, ball.detect, boundary.moveStage, boundary.detectStage, interact.stage, kickOp.stage, catchPoint.stage,
    ...built[0]!.stages, ...built[1]!.stages, ...built[2]!.stages, finish, ledger,
  ];
  const freeKickLoop = createTickLoop(fixedStages);
  const wantsAfterWhistle = built.some((b) => b.wantsAfterWhistle !== undefined);

  // Caches that depend only on content and parameters, never on a play's outcome.
  let langOf: ParamTable | null = null, compiler: lang.FootballLangImpl | null = null;
  let compiledBy = new WeakMap<Assignment, lang.Compiled | null>();
  let movementBy = new WeakMap<SimPlayer, MovementParams>();
  const rosterBy = new WeakMap<SimTeam, Map<number, SimPlayer>>();
  let recorder: TrajectoryRecorder | null = null;

  const compile = (a: Assignment | null | undefined): lang.Compiled | null => {
    if (a === null || a === undefined) return null;
    let c = compiledBy.get(a);
    if (c === undefined) { c = compiler!.compile(a).compiled; compiledBy.set(a, c); }
    if (c !== null) c.reset();
    return c;
  };
  const playerOf = (team: SimTeam, id: number): SimPlayer => {
    let m = rosterBy.get(team);
    if (m === undefined) { m = new Map(); for (const pl of team.players) m.set(pl.playerId, pl); rosterBy.set(team, m); }
    const found = m.get(id);
    if (found === undefined) throw new Error(`player ${id} is on the field but not dressed for team ${team.teamId}`);
    return found;
  };

  function simulatePlay(input: PlayInput): PlayResult {
    const params = input.params, sit = input.situation;
    const q = tickResolverParams(params);
    if (langOf !== params) {
      langOf = params; compiler = lang.createFootballLang({ params, math: input.math });
      compiledBy = new WeakMap(); movementBy = new WeakMap();
    }
    if (contestsOf !== params) { contests = createContests(params, input.math); contestsOf = params; }
    let s0 = content(input);
    setup = s0; current = input;

    // Slots 0 to 10 are the snapping or kicking team, 11 to 21 the other (J1.2.2). A unit of more or fewer than
    // eleven (J4.6.1) is laid on the slots by role: an empty slot is a man who never came on, a man left over is a
    // twelfth man the pre-snap phase flags (fielded.ts). Scrimmage units only: kick units have no role match yet.
    let calls = input.calls;
    if (calls.snapping.players.length !== SLOTS_PER_TEAM || calls.opposing.players.length !== SLOTS_PER_TEAM) {
      const scrimmage = calls.snapping.unit === 'offense' && calls.opposing.unit === 'defense' && s0.kickLook == null;
      if (!scrimmage) throw new Error(`tick resolver: kick units of exactly ${SLOTS_PER_TEAM} only (got ${calls.snapping.players.length} and ${calls.opposing.players.length})`);
      const o = fieldedUnit(calls.snapping.players, s0.presnap.offense.assignments.map((a) => a.role), input.teams[sit.offense]);
      const d = fieldedUnit(calls.opposing.players, s0.presnap.defense.assignments.map((a) => a.role), input.teams[(1 - sit.offense) as 0 | 1]);
      calls = { ...calls, snapping: { ...calls.snapping, players: [...o.players] }, opposing: { ...calls.opposing, players: [...d.players] } } as typeof calls;
      s0 = { ...s0, presnap: {
        ...s0.presnap,
        offense: { ...s0.presnap.offense, fielded: { missing: o.missing, extra: o.extra } },
        defense: { ...s0.presnap.defense, fielded: { missing: d.missing, extra: d.extra } },
      } };
      setup = s0;
    }
    const kp = kinParams(params), fp = fieldParams(params);
    const slots: SlotInfo[] = [];
    for (let s = 0; s < SLOT_COUNT; s++) {
      const snapping = s < SLOTS_PER_TEAM, side = snapping ? sit.offense : ((1 - sit.offense) as 0 | 1);
      const fielded = snapping ? calls.snapping.players[s]! : calls.opposing.players[s - SLOTS_PER_TEAM]!;
      const player = playerOf(input.teams[side], fielded.playerId);
      let mv = movementBy.get(player);
      if (mv === undefined) { mv = movementParams(player, kp, fp).movement; movementBy.set(player, mv); }
      slots.push({ slot: s, playerId: player.playerId, side, role: fielded.role, player, movement: mv, ...(input.repeat?.[String(player.playerId)]?.length ? { repeat: input.repeat[String(player.playerId)]! } : {}) });
    }
    // I4.6.1 a fake called with its trigger: the designated player reads the look before the alignment
    // is walked, and the unit runs the fake or the kick. Its draw is keyed apart from every stream the
    // play uses, so a fake that runs after the read is the unchecked fake to the bit.
    let checkNote: { code: string; playerId: number } | null = null, kickAs: KickKind | null = null;
    const check = s0.kickLook?.check ?? null;
    if (check !== null && check !== undefined) {
      const decided = readCheck(input, s0, s0.kickLook!, check, slots);
      checkNote = { code: decided.fake ? 'kickOp.check.fake' : 'kickOp.check.kick', playerId: slots[check.readerSlot]!.playerId };
      if (!decided.fake) {
        kickAs = s0.kickLook!.kind;
        s0 = { ...check.kick, kickLook: null };
        setup = s0;
      }
    }
    const geometry = input.geometry;
    const world = createTickWorld({
      situation: sit, geometry, frame: playFrame(geometry, fp, sit.ballX, sit.ballY, sit.attackDir, sit.lineToGainX), environment: input.environment,
      streams: input.streams, math: input.math, rules: input.rules, params, slots,
    });

    const O = s0.presnap.offense.assignments;
    // The defense's assignments as played: a completed pre-snap check replaces those it names (G2.5.1).
    let D = s0.presnap.defense.assignments;
    const look = s0.kickLook ?? null;
    const presnapInput = look === null ? s0.presnap : longSnapInput(input, s0.presnap, look, slots);
    const assignmentOf = (s: number): Assignment | undefined => (s < SLOTS_PER_TEAM ? O[s] : D[s - SLOTS_PER_TEAM]);
    const free = isFreeKick(input), pl = world.players, f = world.frame;
    const facing = (s: number): number => ((s < SLOTS_PER_TEAM) === (f.attackDir === 1) ? 0 : PI);
    for (let s = 0; s < SLOT_COUNT; s++) {
      const snapping = s < SLOTS_PER_TEAM, i = s % SLOTS_PER_TEAM, a = assignmentOf(s);
      // Free kick: everyone is at his spot when the ball is kicked. Otherwise the units start in their
      // huddles and the pre-snap phase walks them to their alignment (J5.1).
      const px = free && a ? a.preSnap.align.px : (snapping ? -1 : 1) * q['setup.huddleDepthYd']!;
      const py = free && a ? a.preSnap.align.py : (i - (SLOTS_PER_TEAM - 1) / 2) * q['setup.huddleSpacingYd']!;
      pl.posX[s] = f.originX + px * f.attackDir; pl.posY[s] = f.originY + py * f.attackDir;
      pl.headingRad[s] = facing(s); pl.gazeRad[s] = pl.headingRad[s]!;
    }

    // K1 inputs per slot. A slot whose assignment does not compile runs no rules and stands (J4.6.1).
    const slotPlays: (SlotPlay | null)[] = [];
    const notCompiled: number[] = [];
    const blockers: (lang.Compiled | null)[] = new Array<lang.Compiled | null>(SLOT_COUNT).fill(null);
    for (let s = 0; s < SLOT_COUNT; s++) {
      const part = s0.slots[s] ?? null, a = assignmentOf(s);
      if (part === null || a === undefined) { slotPlays.push(null); continue; }
      const compiled = compile(a);
      blockers[s] = compiled;
      if (compiled === null) notCompiled.push(s);
      const alt = part.alternate !== undefined ? part.alternate : compile(s0.alternates?.[s]);
      slotPlays.push({ ...part, compiled, mind: minds === null ? NEUTRAL_MIND : minds.mind(slots[s]!.playerId), alternate: alt });
      let cohesion = 0;
      const deps = part.dependents ?? [];
      for (const d of deps) cohesion += d.cohesion;
      callCohesion[s] = deps.length > 0 ? cohesion / deps.length : q['setup.defaultCohesion']!;
    }
    callNoise[0] = s0.context.noise?.[0] ?? 0; callNoise[1] = s0.context.noise?.[1] ?? 0;
    // Eyes start each play with the hips: a gaze rule a module set on the last play must not carry into this one (J13.1.1).
    for (let s = 0; s < SLOT_COUNT; s++) perception.gazeWithHips(s);
    // So do his keys and the rest of his settings: perception keeps a setting until it is changed, and a play that
    // sets none (a kick) would otherwise be read with the keys of the play before it, which differ from run to run of
    // the same game in one process.
    for (let s = 0; s < SLOT_COUNT; s++) { perception.configure(s, PERCEPTION_RESET); const cfg = s0.perception[s]; if (cfg !== undefined) perception.configure(s, cfg); }
    let loop = freeKickLoop;
    let shownShell: PlayResult['shownShell'];
    if (free) {
      playerAi.setPlay(slotPlays, s0.context, null);
      plan = null; presnap = null; perceptionFrom = 0;
      interact.setPlay(contests!, null);
      for (let s = 0; s < SLOT_COUNT; s++) blockers[s]?.setBlockTarget(null);
    } else {
      const thePlan = planPresnap(world, presnapInput), pp = presnapParams(params);
      // The shell shown at the snap, on offense-versus-defense plays only (absent on punts and kicks).
      if (input.calls.snapping.unit === 'offense') shownShell = thePlan.shownShell;
      // G2.5.1: a completed check puts the defenders it reached on their new assignment for the play, with the
      // perception settings that go with it. The others play the call as it was (the plan logs their missed check).
      for (const c of thePlan.checks) {
        if (c.patched.length === 0) continue;
        const rule = presnapInput.defense.checks.find((x) => x.name === c.name);
        if (rule === undefined) continue;
        const next = D.slice();
        for (const ts of c.patched) {
          const x = rule.patch!.find((y) => y.teamSlot === ts)!, s = SLOTS_PER_TEAM + ts, part = slotPlays[s];
          next[ts] = x.assignment;
          if (part === null || part === undefined) continue;
          const compiled = compile(x.assignment);
          if (compiled === null && !notCompiled.includes(s)) notCompiled.push(s);
          slotPlays[s] = { ...part, compiled };
          if (x.perception !== undefined) perception.configure(s, x.perception);
        }
        D = next;
      }
      // K1.5.1 rule 2 reads the play clock left when the units are set (J5.8.1), which only the plan knows; and a
      // player the call never reached plays the old assignment (J5.1.3, J4.5.3). A missing substitute is not on the field.
      playerAi.setPlay(slotPlays, s0.context.playClockLeftS === undefined ? { ...s0.context, playClockLeftS: thePlan.setClockLeftS } : s0.context, null);
      const missed: number[] = [];
      for (let s = 0; s < SLOT_COUNT; s++) if (!thePlan.received[s]![0] && !thePlan.missing.includes(s)) missed.push(s);
      playerAi.setMissedCalls(missed);
      plan = thePlan; presnap = createPresnapStages(thePlan, presnapInput);
      perceptionFrom = -q['setup.perceptionLeadTicks']!;
      const sc = input.calls.snapping;
      interact.setPlay(contests!, (blocker, defender) => startingAdvantage(thePlan.startS[blocker]!, thePlan.startS[defender]!, pp), sc.unit === 'kick' && sc.kickKind === 'punt', s0.carrier?.designed?.aimPy ?? null);
      // F5, J5.4.2: the called protection as the identifier set it. Each blocker in it blocks his own man, gap or
      // scan list, and football-lang aims him there; a blocker outside it (or any play with none) takes the nearest.
      const bound = thePlan.protection.binding;
      // F7.1 play action: on a pass play the passer is known to the blocks even with no bound protection (interact.ts).
      const passPlay = s0.qb?.kind === 'pass' || s0.qb?.kind === 'hailMary';
      interact.setProtection(bound, bound !== null || passPlay ? () => services.protectedPasser() : null);
      if (bound !== null) {
        world.emit({ type: 'detail', t: thePlan.firstTick * TICK_S, code: thePlan.protection.recognized && !thePlan.protection.dropped ? 'presnap.protection_set' : 'presnap.protection_misset', playerIds: [slots[thePlan.protection.identifierSlot]!.playerId], spot: null, value: thePlan.protection.free.length });
        const n = thePlan.protection.rushers;
        world.emit({ type: 'detail', t: thePlan.firstTick * TICK_S, code: thePlan.protection.simulated ? 'presnap.protection_vs_sim' : n >= 6 ? 'presnap.protection_vs_6' : n === 5 ? 'presnap.protection_vs_5' : n === 4 ? 'presnap.protection_vs_4' : 'presnap.protection_vs_3', playerIds: [], spot: null, value: n });
      }
      for (let s = 0; s < SLOTS_PER_TEAM; s++) {
        const compiled = blockers[s]!;
        if (compiled === null) continue;
        const slot = s;
        compiled.setBlockTarget(bound === null || bound.man[s] === -3 ? null : () => interact.blockTarget(world, slot));
      }
      loop = createTickLoop([...presnap.stages, ...fixedStages]);
    }
    const snapOf = (): ReturnType<PlayServices['snap']> => (presnap === null ? null : presnap.snap());
    kickOp.setPlay(input, O, s0.context.pressure ?? 0, snapOf, look, kickAs);
    catchPoint.setPlay(contests!);
    routeCuts.setPlay(world, assignmentOf);
    keyEvidence.setPlay(assignmentOf);
    interact.setDuo((sl) => (assignmentOf(sl)?.behavior.params as { scheme?: string } | undefined)?.scheme === 'duo');
    interact.setZone((sl) => { const sc = (assignmentOf(sl)?.behavior.params as { scheme?: string } | undefined)?.scheme; return sc === 'wideZone' ? 1 : sc === 'insideZone' || sc === 'splitZone' ? 2 : 0; });
    for (const b of built) b.setPlay?.(world);

    const full = input.options.detail === 'full', stopAtTick = input.options.stopAtTick;
    if (full && recorder === null) recorder = createTrajectoryRecorder();
    if (checkNote !== null) world.emit({ type: 'detail', t: 0, code: checkNote.code, playerIds: [checkNote.playerId], spot: null, value: null });
    for (const s of notCompiled) world.emit({ type: 'detail', t: (free ? 0 : plan!.firstTick) * TICK_S, code: 'tick.assignment_not_compiled', playerIds: [slots[s]!.playerId], spot: null, value: null });
    loop.run(world, {
      observer: full ? recorder : null, afterWhistle: wantsAfterWhistle,
      stopAt: stopAtTick === undefined ? null : (w) => w.tick >= stopAtTick,
    });

    // The truth record (J1.6.2).
    const events = orderEvents(world.events);
    let dead: Extract<TruthEvent, { type: 'dead_ball' }> | null = null;
    for (const e of events) if (e.type === 'dead_ball') { dead = e; break; }
    const live = dead !== null && dead.reason !== 'pre_snap_foul' && dead.reason !== 'period_ended_before_snap';
    const liveDurationTenths = live ? Math.max(0, Math.round(dead!.t * 10)) : 0;
    // B7.7.1 impetus, as far as the physical record can say it: the team whose force put the ball on or behind the
    // goal line where it became dead. That is the last team to hold it outside that end zone, and the snapping or
    // kicking team when nobody did (a kick that rolls in). It is not the team that held it when it died: a returner
    // who picks a kick up in his own end zone and is tackled there has a touchback, and naming his team here made
    // every such kickoff a safety, with a safety kick after it.
    let endZoneImpetus: 0 | 1 | null = null;
    if (dead !== null && live && (dead.spot.x <= geometry.goalLineWestX || dead.spot.x >= geometry.goalLineEastX)) {
      const west = dead.spot.x <= geometry.goalLineWestX;
      endZoneImpetus = slots[0]!.side;
      for (const e of events) {
        if (e.type !== 'possession' || e.t > dead.t) continue;
        if (west ? e.spot.x > geometry.goalLineWestX : e.spot.x < geometry.goalLineEastX) endZoneImpetus = e.side;
      }
    }
    const truth: PlayTruth = {
      resolverId: 'tick', resolverVersion: TICK_RESOLVER_VERSION, gameId: sit.gameId, playNumber: sit.playNumber,
      originX: f.originX, originY: f.originY, attackDir: sit.attackDir, liveDurationTenths, endZoneImpetus, events,
    };
    const deltas: PlayerDelta[] = [];
    for (let s = 0; s < SLOT_COUNT; s++) {
      let hit = 0;
      for (const b of hitSources) if (b.hitLoad) hit += b.hitLoad(s);
      const cost = energyTaken ? energyAtWhistle[s]! : movement.energyCost(s);
      deltas.push({ playerId: slots[s]!.playerId, energyCost: cost < 0 ? 0 : cost > 1 ? 1 : cost, hitLoad: hit < 0 ? 0 : hit, onField: true });
    }
    const explain = full ? {
      playerAi: playerAi.explain().slice(), deviations: playerAi.deviations().slice(),
      modules: built.map((b, i) => ({ id: plugs[i]!.id, rows: b.explain ? b.explain().slice() : [] })),
    } : null;
    const result: PlayResult = { truth, deltas, liveDurationTenths, trajectory: full && recorder !== null ? recorder.finish() : null, explain, ...(shownShell ? { shownShell } : {}) };
    setup = null; current = null;
    return result;
  }

  /**
   * The pre-snap input of a play from a kicking look (F12.7.1): the long snapper snaps to the man the
   * look names, and the ball flies there at the speed J9.4.3 gives a punt snap (0.75 s to a punter at
   * 14 to 15 yd at grade 50, each z of long snapping taking its 0.03 s off), so the snap of a fake takes
   * what the snap of the kick takes. A content error throws: a saved game can never hold such a play.
   */
  const longSnapInput = (input: PlayInput, base: PresnapInput, look: KickLook, slots: readonly SlotInfo[]): PresnapInput => {
    const where = `game ${input.situation.gameId} play ${input.situation.playNumber}`;
    if (input.calls.snapping.unit !== 'offense') throw new Error(`tick resolver: ${where} has a kicking look on a kick call; the look is for an offensive call snapped from a kicking formation`);
    const O = base.offense.assignments, snapper = snapperOf(O), to = look.snapTo;
    if (!Number.isInteger(to) || to < 0 || to >= SLOTS_PER_TEAM || O[to] === undefined) throw new Error(`tick resolver: ${where}: the kicking look snaps to team slot ${String(to)}, which is not one of the eleven`);
    if (to === snapper) throw new Error(`tick resolver: ${where}: the kicking look snaps the ball to the snapper`);
    const bp = ballParams(input.params), q = tickResolverParams(input.params);
    const zSnap = issToZ(snapper >= 0 ? (slots[snapper]!.player.attributes['long_snap'] ?? 50) : 50);
    const flightYps = q['kickLook.puntSnapDepthYd']! / (bp['block.puntSnapS']! - bp['block.puntPerZS']! * zSnap);
    return { ...base, snap: { toTeamSlot: to, long: true, flightYps } };
  };

  /**
   * I4.6.1 the trigger read: is the look there in what the defense shows, and does the designated player
   * read it right. One uniform from his own `mental` stream under the extra scope field `kickCheck`.
   * Content errors throw: a saved game can never hold such a play.
   */
  const readCheck = (input: PlayInput, s0: PlaySetup, look: KickLook, check: KickLookCheck, slots: readonly SlotInfo[]): { fake: boolean } => {
    const sit = input.situation, where = `game ${sit.gameId} play ${sit.playNumber}`;
    validateLook(check.look, where);
    const r = check.readerSlot;
    if (!Number.isInteger(r) || r < 0 || r >= SLOTS_PER_TEAM) throw new Error(`tick resolver: ${where}: the fake's reader is team slot ${String(r)}, which is not one of the eleven`);
    const O = s0.presnap.offense.assignments, K = check.kick.presnap.offense.assignments;
    let same = O.length === K.length;
    for (let i = 0; same && i < O.length; i++) {
      const a = O[i]!.preSnap.align, b = K[i]!.preSnap.align;
      if (a.px !== b.px || a.py !== b.py) same = false;
    }
    if (!same) throw new Error(`tick resolver: ${where}: the kick a ${look.kind} fake falls back to must line up in the same alignment as the fake`);
    const D = s0.presnap.defense;
    const present = lookShown(check.look, O, D.assignments, D.disguise);
    const q = tickResolverParams(input.params);
    const reader = slots[r]!;
    const pRight = checkReadChance(reader.player.attributes['play_recognition'] ?? 50, check.repped, q, input.math);
    const u = input.streams('mental', [sit.gameId, sit.playNumber, reader.playerId, 'kickCheck']).uniform();
    const right = u < pRight;
    return { fake: right ? present : !present };
  };

  const content = (input: PlayInput): PlaySetup => {
    const s = options.content.setup(input);
    if (s === null) throw new Error(`tick resolver: the content set has no entry for the calls of game ${input.situation.gameId} play ${input.situation.playNumber}`);
    if (s.slots.length !== SLOT_COUNT || s.perception.length !== SLOT_COUNT) throw new Error(`tick resolver: a play setup needs ${SLOT_COUNT} slot rows and perception rows`);
    return s;
  };

  const moduleVersions: Record<string, string> = { tickResolver: TICK_RESOLVER_VERSION };
  for (const plug of plugs) moduleVersions[plug.id] = plug.version;

  return {
    id: 'tick',
    version: TICK_RESOLVER_VERSION,
    mayProduceSavedResults: standIns.length === 0,
    simulatePlay,
    report: { standIns, moduleVersions },
  };
}
