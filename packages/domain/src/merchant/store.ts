import type { MexicanTimeZone } from '../shared/mexican-time-zone.js';
import { err, ok, type Result } from '../shared/result.js';
import type { MerchantId, StoreId } from '../shared/ids.js';
import type { EntryCode } from './entry-code.js';
import {
  isSuspended,
  resumePaymentAccount,
  suspendPaymentAccount,
  type PaymentAccount,
  type SuspensionReason,
} from './payment-account.js';
import type {
  InvoicingCertificate,
  InvoicingIssuer,
  InvoicingMode,
  InvoicingSetup,
} from './invoicing-setup.js';

/**
 * How a store collects money.
 * - `live`: real CoDi charges into the pey account connected for the store.
 * - `demo`: the simulated provider. New stores created from the PWA start here; during the
 *   hackathon only Kati (the team's store registered at `/alta`) charges real money, and a
 *   simulated payment still exercises the whole flow (checkout, webhook, signed receipt, staff
 *   verification).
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
  /**
   * The merchant account that owns this store. Optional so snapshots written before merchant
   * accounts existed (including the seeded demo stores) still restore; those are `null`.
   */
  readonly merchantId?: MerchantId | null;
  /**
   * The merchant's own provider account, when connected. Optional so snapshots written before
   * payment accounts existed still restore. Identifiers only, never credentials.
   */
  readonly paymentAccount?: PaymentAccount | null;
  /**
   * The store's CFDI setup (#122). Optional so snapshots written before invoicing existed still
   * restore; those are `null` (not configured).
   */
  readonly invoicing?: InvoicingSetup | null;
  /**
   * True only for the fictional store whose sales, receipts and exit checks were loaded by the
   * demonstration seed (#108). It is a label about the data, never a payment mode: the screens
   * must say the numbers are demonstration data, whichever merchant is looking. Optional so
   * snapshots written before the seed existed restore; those are `false`.
   */
  readonly demoData?: boolean;
  /**
   * When the store left Al Tiro (#385): its owner or the platform admin archived it. An archived
   * store is out of every list and its entry code opens nothing, but the code stays reserved (a
   * printed QR must never point at another store) and its receipts stay verifiable. Optional so
   * snapshots written before archiving existed restore as active.
   */
  readonly archive?: StoreArchive | null;
}

/** Who archived a store, when, and why (#385). `by` is the merchant or admin account id. */
export interface StoreArchive {
  readonly at: Date;
  readonly by: string;
  readonly reason: string | null;
}

export const MAX_ARCHIVE_REASON = 200;

/** Where a store's provider credentials live in the secret store, unless the account says otherwise. */
export function defaultSecretRef(id: StoreId): string {
  return `store/${id}/pey`;
}

/**
 * Whether `ref` lives under this store's own namespace (`store/<id>` or `store/<id>/…`). Refs
 * select credentials, so an account may only point at its own store's: otherwise one store
 * could charge with another merchant's key (AGENTS.md §2.11).
 */
export function ownsSecretRef(id: StoreId, ref: string): boolean {
  const own = `store/${id}/`;
  return ref.startsWith(own) && ref.length > own.length;
}

/** The trimmed, single-spaced name and branch a store is registered or renamed with. */
function storeLabel(
  nameInput: string,
  branchInput: string | null | undefined,
): Result<{ name: string; branch: string | null }, StoreError> {
  const name = nameInput.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > MAX_STORE_NAME) return err('invalid-name');
  const branch = branchInput?.trim().replace(/\s+/g, ' ') || null;
  if (branch !== null && branch.length > MAX_BRANCH_NAME) return err('invalid-branch');
  return ok({ name, branch });
}

/** A merchant's store: the tenant everything else is scoped to. */
export class Store {
  private constructor(private readonly state: StoreSnapshot) {}

  static restore(snapshot: StoreSnapshot): Store {
    const account = snapshot.paymentAccount ?? null;
    return new Store({
      ...snapshot,
      // Stores seeded or saved before merchant accounts have no owner.
      merchantId: snapshot.merchantId ?? null,
      // Stores saved before invoicing existed are not configured.
      invoicing: snapshot.invoicing ?? null,
      // Only the demonstration seed marks a store; every other snapshot is real data.
      demoData: snapshot.demoData ?? false,
      // Snapshots written before archiving existed are active stores.
      archive: snapshot.archive ?? null,
      // Accounts saved before credentials were per store carry only the key ids.
      paymentAccount:
        account === null
          ? null
          : {
              ...account,
              apiKeyId: account.apiKeyId ?? null,
              secretRef: account.secretRef ?? defaultSecretRef(snapshot.id),
              webhookUrl: account.webhookUrl ?? null,
              codiStatus: account.codiStatus ?? null,
              // Snapshots written before suspension existed were never suspended.
              suspendedAt: account.suspendedAt ?? null,
              suspensionReason: account.suspensionReason ?? null,
              // Snapshots written before rotation existed were never rotated.
              webhookSecretRotatedAt: account.webhookSecretRotatedAt ?? null,
              previousWebhookSecretRetiredAt: account.previousWebhookSecretRetiredAt ?? null,
            },
    });
  }

  static register(props: {
    readonly id: StoreId;
    readonly name: string;
    readonly branch: string | null;
    readonly entryCode: EntryCode;
    readonly paymentMode: PaymentMode;
    readonly now: Date;
    /** The owning merchant. Absent only for seeded demonstration stores. */
    readonly merchantId?: MerchantId | null;
  }): Result<Store, StoreError> {
    const label = storeLabel(props.name, props.branch);
    if (!label.ok) return err(label.error);
    const { name, branch } = label.value;

    return ok(
      new Store({
        id: props.id,
        name,
        branch,
        entryCode: props.entryCode.value,
        paymentMode: props.paymentMode,
        createdAt: props.now,
        merchantId: props.merchantId ?? null,
        paymentAccount: null,
        invoicing: null,
        archive: null,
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

  get paymentAccount(): PaymentAccount | null {
    return this.state.paymentAccount ?? null;
  }

  /** The merchant that owns this store; `null` for the seeded demonstration stores. */
  get merchantId(): MerchantId | null {
    return this.state.merchantId ?? null;
  }

  /**
   * Whether this store's sales history is demonstration data (#108). Screens that show its
   * metrics must label them as such; it says nothing about whether payments are simulated.
   */
  get hasDemoData(): boolean {
    return this.state.demoData ?? false;
  }

  /** True only for the owning merchant: another merchant must see the store as not found. */
  ownedBy(merchantId: MerchantId): boolean {
    return this.state.merchantId === merchantId;
  }

  /**
   * Changes how the store collects money. Going `live` is an explicit, verified step (the
   * merchant connected an active account), never a side effect of storing a credential.
   */
  withPaymentMode(paymentMode: PaymentMode): Store {
    return new Store({ ...this.state, paymentMode });
  }

  /**
   * Links the merchant's provider account. Replacing an existing one is allowed (a new key);
   * the payment mode does not change here: going `live` is a separate, verified step.
   */
  connectPaymentAccount(account: PaymentAccount): Store {
    // Refs are derived from the store id by the caller, never typed by a merchant: a foreign
    // one is a programming error.
    if (!ownsSecretRef(this.state.id, account.secretRef)) {
      throw new Error('A payment account cannot use credentials stored for another store');
    }
    return new Store({ ...this.state, paymentAccount: account });
  }

  /** Forgets the provider account (offboarding or a revoked key). */
  disconnectPaymentAccount(): Store {
    return new Store({ ...this.state, paymentAccount: null });
  }

  /**
   * True when the store has a provider account that cannot charge: no new charge is attempted
   * through stale credentials. `suspend()` does not invent a payment mode; the callers that
   * suspend while charging was possible degrade the store to `demo` in the same save.
   */
  get isSuspended(): boolean {
    return isSuspended(this.state.paymentAccount ?? null);
  }

  get suspensionReason(): SuspensionReason | null {
    return this.state.paymentAccount?.suspensionReason ?? null;
  }

  /**
   * Blocks new charges on the connected account (a revoked key, or pey reporting the CoDi account
   * `ERROR`). Throws when nothing is connected: suspending nothing is a programming error, not an
   * expected outcome.
   */
  suspend(reason: SuspensionReason, now: Date): Store {
    const account = this.state.paymentAccount ?? null;
    if (account === null) throw new Error('Cannot suspend a store without a payment account');
    return new Store({ ...this.state, paymentAccount: suspendPaymentAccount(account, reason, now) });
  }

  /** Clears a suspension. Idempotent; the payment mode is left to refresh/connect. */
  resume(): Store {
    const account = this.state.paymentAccount ?? null;
    if (account === null) return this;
    return new Store({ ...this.state, paymentAccount: resumePaymentAccount(account) });
  }

  get invoicing(): InvoicingSetup | null {
    return this.state.invoicing ?? null;
  }

  /**
   * Sets who issues the CFDI, the issuer profile and, when given, the time zone of the place of
   * issue (#146; omitted keeps the current one). Changing the RFC drops the registered CSD (it
   * belongs to the old RFC); keeping it keeps the CSD. Validation of the issuer is the caller's
   * (`createInvoicingIssuer`).
   */
  configureInvoicing(
    issuer: InvoicingIssuer,
    mode: InvoicingMode,
    now: Date,
    timeZone?: MexicanTimeZone,
  ): Store {
    const current = this.state.invoicing ?? null;
    const certificate = current !== null && current.issuer.rfc === issuer.rfc ? current.certificate : null;
    const zone = timeZone ?? current?.timeZone;
    return new Store({
      ...this.state,
      invoicing: { issuer, mode, certificate, ...(zone ? { timeZone: zone } : {}), updatedAt: now },
    });
  }

  /**
   * Records the CSD the PAC accepted. Throws on a store without a profile or a certificate of
   * another RFC: the use case checks both, so reaching here is a programming error.
   */
  withInvoicingCertificate(certificate: InvoicingCertificate, now: Date): Store {
    const current = this.state.invoicing ?? null;
    if (current === null) throw new Error('Cannot record a certificate before the invoicing profile');
    if (current.issuer.rfc !== certificate.rfc) throw new Error('The certificate belongs to another RFC');
    return new Store({ ...this.state, invoicing: { ...current, certificate, updatedAt: now } });
  }

  /** Whether the store left Al Tiro (#385): out of every list, its entry code opens nothing. */
  get isArchived(): boolean {
    return (this.state.archive ?? null) !== null;
  }

  get archive(): StoreArchive | null {
    return this.state.archive ?? null;
  }

  /**
   * Changes the name and branch the shoppers and the staff see (#385). The entry code does not
   * change: it is printed on the door. Same rules as registering; an archived store is frozen.
   */
  rename(nameInput: string, branchInput: string | null): Result<Store, StoreError | 'store-archived'> {
    if (this.isArchived) return err('store-archived');
    const label = storeLabel(nameInput, branchInput);
    if (!label.ok) return err(label.error);
    return ok(new Store({ ...this.state, ...label.value }));
  }

  /**
   * Takes the store out of Al Tiro (#385). The caller deletes the provider credentials first
   * (offboarding, same as disconnecting); here the account is forgotten and the store returns to
   * the simulated provider, so nothing can charge through it again. Idempotent: archiving an
   * archived store keeps the first record.
   */
  archiveBy(by: string, reason: string | null, now: Date): Result<Store, 'invalid-reason'> {
    if (this.isArchived) return ok(this);
    const trimmed = reason?.trim().replace(/\s+/g, ' ') || null;
    if (trimmed !== null && trimmed.length > MAX_ARCHIVE_REASON) return err('invalid-reason');
    return ok(
      new Store({
        ...this.state,
        paymentAccount: null,
        paymentMode: 'demo',
        archive: { at: now, by, reason: trimmed },
      }),
    );
  }

  /** "Súper Al Tiro Demo · Centro" for screens that need one line. */
  get displayName(): string {
    return this.state.branch === null ? this.state.name : `${this.state.name} · ${this.state.branch}`;
  }

  toSnapshot(): StoreSnapshot {
    return this.state;
  }
}
