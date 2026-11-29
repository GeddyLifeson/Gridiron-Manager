// The user's cutdown desk in a career (M6.4, M6 "Who decides", L5.2.1). He files keep and release requests on
// his own club before the roster cycle cuts it to the limit; the world's general manager board runs with the
// requests laid over it (cutdown.ts, newgame binding `withUserCutdown`). His authority comes from the club's
// own record: the job that holds `finalSay.roster` (W-29). Holding it himself he decides (or has handed the
// field to his personnel man for now); otherwise every request goes to whoever holds it, weighed by that
// person's respect for him (L1.1.1 relationship record, neutral 50 with none). Orders are spent at the cut;
// the report of how each request went stays until the next season's orders are filed (M6.4.3).
import type { personnel } from '@gm/league';
import type { loop } from '@gm/world';
import { respectOf } from '../relationships/index.ts';
import type { Authority } from '../read-models/draft-room/authority.ts';
import type { CutdownOrders, CutdownOutcome, CutdownRequest, CutdownResult } from './cutdown.ts';
import type { UserCutdown } from '../newgame/binding.ts';

/** How the last cutdown on his club went (M6.4.3). */
export interface CutdownReport {
  readonly season: number;
  readonly teamId: number;
  readonly keep: readonly number[];
  readonly outcomes: readonly CutdownOutcome[];
}

export interface CutdownDeskSave {
  readonly version: 1;
  readonly orders: CutdownOrders | null;
  /** He holds the roster and handed it to his personnel man for now (L5.2.1 delegated). */
  readonly delegated: boolean;
  readonly last: CutdownReport | null;
}

/** Who decides the cut on his club, and the person he must persuade when he does not (L5.2.1). */
export interface CutdownAuthority {
  readonly authority: Authority;
  /** Holder of the roster field: a person id, or null for the owner or administrator (no job holds it). */
  readonly holderPersonId: number | null;
  /** The holder's respect for him, 0 to 1 (0.5 with no record). */
  readonly relationship: number;
}

/** Neutral respect (0 to 100 scale) when the holder has no record of him. */
const NEUTRAL_RESPECT = 50;

export class CutdownDesk {
  private orders: CutdownOrders | null = null;
  private delegated = false;
  private last: CutdownReport | null = null;

  /** The requests filed for the next cut, or null with none. */
  get filed(): CutdownOrders | null { return this.orders; }
  /** How the last cut on his club went. */
  get report(): CutdownReport | null { return this.last; }
  get isDelegated(): boolean { return this.delegated; }

  /** Files (or replaces) his request on one player; a request on another club starts a fresh order list. */
  request(teamId: number, r: CutdownRequest): void {
    const keep = this.orders && this.orders.teamId === teamId ? this.orders.requests.filter((x) => x.personId !== r.personId) : [];
    this.orders = { teamId, requests: [...keep, r] };
  }

  /** Withdraws his request on one player. */
  withdraw(personId: number): void {
    if (!this.orders) return;
    const requests = this.orders.requests.filter((x) => x.personId !== personId);
    this.orders = requests.length > 0 ? { teamId: this.orders.teamId, requests } : null;
  }

  clear(): void { this.orders = null; }

  /** Hands the roster to his personnel man, or takes it back; meaningful only where he holds the field. */
  setDelegated(on: boolean): void { this.delegated = on; }

  /** His authority over the cut on a club (W-29 `finalSay.roster`, L5.2.1). */
  authorityOn(world: loop.LiveWorld, teamId: number): CutdownAuthority {
    const user = world.userPersonId;
    const jobId = world.teams.find((t) => t.id === teamId)?.finalSay?.roster ?? null;
    const holder = jobId === null ? null : world.jobs.get(jobId)?.holderPersonId ?? null;
    if (user !== null && holder === user) return { authority: this.delegated ? 'delegated' : 'decide', holderPersonId: holder, relationship: 1 };
    const respect = holder !== null && user !== null ? respectOf(world, holder, user) ?? NEUTRAL_RESPECT : NEUTRAL_RESPECT;
    return { authority: 'advise', holderPersonId: holder, relationship: Math.min(1, Math.max(0, respect / 100)) };
  }

  /**
   * The roster cycle's hook for the seat club (bindSystems `cutdownUser`): his orders with his authority, or
   * undefined with no orders on that club or no job there. The orders are spent and the report kept when the
   * cut runs.
   */
  binding(world: loop.LiveWorld, seatTeamId: number, onSeatStaff: boolean): UserCutdown | undefined {
    const o = this.orders;
    if (!o || o.teamId !== seatTeamId || !onSeatStaff) return undefined;
    const a = this.authorityOn(world, seatTeamId);
    return {
      orders: o,
      voice: { authority: a.authority, relationship: a.relationship },
      onResolved: (r: CutdownResult) => {
        this.last = { season: world.date.seasonYear, teamId: o.teamId, keep: [...r.keep], outcomes: [...r.outcomes] };
        this.orders = null;
      },
    };
  }

  /** Requests of one strength on the filed orders (the standing he has put at stake, M3.6.2). */
  countBy(strength: personnel.Strength): number { return this.orders?.requests.filter((r) => r.strength === strength).length ?? 0; }

  save(): CutdownDeskSave { return { version: 1, orders: this.orders, delegated: this.delegated, last: this.last }; }

  static restore(s: CutdownDeskSave): CutdownDesk {
    if (s.version !== 1) throw new Error(`cutdown desk: save version ${String(s.version)} is not supported`);
    const d = new CutdownDesk();
    d.orders = s.orders;
    d.delegated = s.delegated;
    d.last = s.last;
    return d;
  }
}
