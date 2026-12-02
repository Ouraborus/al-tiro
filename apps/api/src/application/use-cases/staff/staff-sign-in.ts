import { err, ok, type Result, type StoreId } from '@al-tiro/domain';
import type { StaffCredentials } from '../../ports/staff-credentials.js';
import type { StoreDirectory } from '../../ports/store-directory.js';

export interface StaffSignInInput {
  readonly storeCode: string;
  readonly pin: string;
}

export interface StaffSession {
  readonly token: string;
  readonly store: { readonly id: StoreId; readonly name: string };
}

/**
 * The single failure: a wrong store code, a wrong PIN and a store without staff access all answer
 * the same way, so the endpoint cannot be used to enumerate stores.
 */
export type StaffSignInError = 'invalid-credentials';

export interface StaffSignInDependencies {
  readonly stores: StoreDirectory;
  readonly credentials: StaffCredentials;
}

/** Exchanges the store code and PIN at the counter for the bearer token staff endpoints accept. */
export class StaffSignIn {
  constructor(private readonly deps: StaffSignInDependencies) {}

  async execute({ storeCode, pin }: StaffSignInInput): Promise<Result<StaffSession, StaffSignInError>> {
    const store = await this.deps.stores.findByEntryCode(storeCode);
    if (!store) return err('invalid-credentials');

    const storeId = await this.deps.credentials.storeIdForPin(pin);
    if (storeId !== store.id) return err('invalid-credentials');

    const token = await this.deps.credentials.tokenFor(store.id);
    if (!token) return err('invalid-credentials');

    return ok({ token, store: { id: store.id, name: store.name } });
  }
}
