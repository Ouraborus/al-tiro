import { err, ok, type Result } from '../shared/result.js';
import type { StoreId } from '../shared/ids.js';
import type { EntryCode } from './entry-code.js';

/**
 * How a store collects money.
 * - `live`: the merchant's own pey account, real CoDi charges.
 * - `demo`: the simulated provider. New stores created from the PWA start here: the hackathon
 *   rules allow real charges only from the demo store, and a simulated payment still exercises
 *   the whole flow (checkout, webhook, signed receipt, staff verification).
 */
export type PaymentMode = 'live' | 'demo';

export const MAX_STORE_NAME = 80;
export const MAX_BRANCH_NAME = 60;

export type StoreError = 'invalid-name' | 'invalid-branch';

export interface StoreSnapshot {
  readonly id: StoreId;
  readonly name: string;
  /** Optional branch label ("Sucursal Centro"). */
  readonly branch: string | null;
  readonly entryCode: string;
  readonly paymentMode: PaymentMode;
  readonly createdAt: Date;
}

/** A merchant's store: the tenant everything else is scoped to. */
export class Store {
  private constructor(private readonly state: StoreSnapshot) {}

  static restore(snapshot: StoreSnapshot): Store {
    return new Store(snapshot);
  }

  static register(props: {
    readonly id: StoreId;
    readonly name: string;
    readonly branch: string | null;
    readonly entryCode: EntryCode;
    readonly paymentMode: PaymentMode;
    readonly now: Date;
  }): Result<Store, StoreError> {
    const name = props.name.trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > MAX_STORE_NAME) return err('invalid-name');

    const branch = props.branch?.trim().replace(/\s+/g, ' ') || null;
    if (branch !== null && branch.length > MAX_BRANCH_NAME) return err('invalid-branch');

    return ok(
      new Store({
        id: props.id,
        name,
        branch,
        entryCode: props.entryCode.value,
        paymentMode: props.paymentMode,
        createdAt: props.now,
      }),
    );
  }

  get id(): StoreId {
    return this.state.id;
  }
  get name(): string {
    return this.state.name;
  }
  get branch(): string | null {
    return this.state.branch;
  }
  get entryCode(): string {
    return this.state.entryCode;
  }
  get paymentMode(): PaymentMode {
    return this.state.paymentMode;
  }
  get createdAt(): Date {
    return this.state.createdAt;
  }

  /** "Súper Al Tiro Demo · Centro" for screens that need one line. */
  get displayName(): string {
    return this.state.branch === null ? this.state.name : `${this.state.name} · ${this.state.branch}`;
  }

  toSnapshot(): StoreSnapshot {
    return this.state;
  }
}
