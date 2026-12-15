# ADR-0006 — Merchant secrets encrypted at rest

Status: **accepted** (2026-12-02). Issue: #97, part of #33.

## Context

Each merchant hands us a pey API key and a `whsec_…` webhook signing secret. With per-store pey
accounts (#33) these can no longer live only in deployment environment variables: they are
entered at onboarding and stored by the API. They must never appear in a store snapshot, a log,
an API response or the PWA bundle, and a copy of the database alone must not reveal them.

## Decision

1. **A `SecretStore` port** (`apps/api/src/application/ports/secret-store.ts`): `put(ref, value)`,
   `get(ref)`, `delete(ref)`, plus a `durable` capability flag (`false` for the in-memory fake,
   `true` when writes are encrypted at rest). The owning record (the store) keeps only `ref`, an
   opaque, non-secret identifier namespaced by tenant (`store/<storeId>/pey-api-key`). Expected
   failures are `Result`s: `not-found`, `unavailable`, `corrupted`. A read-only `SecretReader`
   subset serves deployment-level credentials (`EnvSecretStore`).
2. **AES-256-GCM** from `node:crypto` (`EncryptedSecretStore`). A fresh random 96-bit IV per write;
   the ref is the additional authenticated data, so a ciphertext copied under another ref fails
   authentication instead of decrypting as the wrong merchant's key. Tampering with the IV,
   ciphertext, tag or ref answers `corrupted`; changing the key id to one that is not configured
   answers `unavailable` (see 3).
3. **Versioned master keys.** `SECRETS_MASTER_KEY` (32 bytes, base64) with `SECRETS_MASTER_KEY_ID`.
   Each record stores the id of the key that encrypted it. Retired keys stay configured in
   `SECRETS_PREVIOUS_MASTER_KEYS` for decryption; writing a value again re-encrypts it under the
   active key. A record whose key is no longer configured answers `unavailable` (fixable by
   configuration), not `corrupted`.
4. **Ciphertext in SQLite** through a small `SecretRecords` abstraction owned by the secrets
   adapter (in-memory and SQLite implementations). The SQLite table `secret_records` is created by
   numbered migration 5, like every other table ([ADR-0003](0003-persistence-sqlite-snapshots.md)).
   Rows hold only `ref`, `key_id`, `iv`, `ciphertext` and `auth_tag`; `key_id` is indexed so
   rotation can find the records still under an old key.
5. **Logs carry refs and key ids only.** Storage errors are logged by error name, never by message,
   so a driver message cannot echo a value.

## Alternatives rejected

- **A managed KMS** (AWS KMS, GCP KMS): stronger key custody, but a new cloud account and network
  dependency for a single-instance hackathon deployment. The port lets a KMS-backed adapter replace
  this one without touching callers.
- **Encrypting inside the store snapshot**: couples the `Store` aggregate to cryptography and puts
  ciphertext in every snapshot copy and log of it.
- **Deterministic IVs or AES-CBC**: GCM with random IVs gives authenticated encryption; at a few
  writes per store the random-IV collision bound is not a concern.

## Consequences

- Losing the master key makes every stored secret unreadable: operators keep a copy outside the
  deployment (docs/OPERATIONS.md). Merchants would have to enter their credentials again.
- Rotation (runbook in docs/OPERATIONS.md): deploy a new `SECRETS_MASTER_KEY` and id, move the
  old one to `SECRETS_PREVIOUS_MASTER_KEYS`, re-`put` the values still under the old key
  (`SELECT ref FROM secret_records WHERE key_id = ?`), and drop the old key only once that query
  returns no rows.
- The key is optional in fake and sandbox mode; boot fails on a malformed key. Since #177 a
  production boot without `SECRETS_MASTER_KEY` fails fast, and `ConnectPaymentAccount` refuses to
  record a connection on a non-durable store, because the store record would otherwise outlive
  credentials lost on the next restart.

> **Update (#340, #417).** `EnvSecretStore` (the read-only deployment-level adapter) was removed
> when the team's store moved to `/alta`; the wired adapters are `EncryptedSecretStore` and the
> in-memory fake only.
