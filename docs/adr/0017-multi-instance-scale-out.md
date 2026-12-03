# ADR-0017 — Multi-instance scale-out: server database, shared realtime and leased background work

- **Status:** proposed
- **Date:** 2026-12-03
- **Issue:** #188
- **Context:** AGENTS.md §2.10 ("stateless API processes, no in-process state that breaks with a
  second instance") and §3 (ports and adapters). Today the API runs as **one** Render instance with
  a persistent disk; the ports are in place, but three adapters are single-process by construction.

## What one instance means today

| Concern | Current adapter | Why it blocks a second instance |
|---|---|---|
| Persistence | `node:sqlite`, synchronous, one writer, file on one disk (`apps/api/src/adapters/persistence/sqlite/**`, ADR-0003, ADR-0007) | Two processes on a shared file is unreliable (locking, WAL over NFS) and the disk is a single point of failure |
| Realtime (SSE) | `InMemoryEventBus` (`apps/api/src/adapters/realtime/in-memory-event-bus.ts`) | Events only reach clients connected to the same process: a webhook handled by instance A never wakes a shopper waiting on instance B |
| Background work | `startRecurring` per-process overlap guard (`apps/api/src/main/scheduler.ts`, #176) + `JobLease` used only for global invoices | Two instances would both reconcile payments and both run retention/cleanup |
| Provider idempotency | `PeyGatewayFactory` per-store cache in process memory (`apps/api/src/adapters/payments/pey-gateway-factory.ts`) | Losing the cache on restart is documented as safe; with two instances the same checkout may create provider state from different processes unless the key is deterministic |
| Webhook dedupe | One receipt per checkout, guarded in the repositories (#174) | Correct for the money path, but the provider event identity is not persisted, so dedupe is a side effect of business state rather than a guarantee |
| Secrets | Encrypted `SecretStore` rows in SQLite (`SECRETS_MASTER_KEY`, ADR-0006) | Portable as ciphertext once persistence moves to Postgres; the key stays in the environment/secret manager |

This is deliberate for the hackathon demo: one image, one disk, one command, no external services
(ADR-0007). It is not a claim that the current composition scales horizontally.

## Decision

Scale **by adapter**, in independently shippable phases; use cases, ports and HTTP behaviour do not
change. Target topology:

```
PWA (static, CDN) ──HTTPS──> load balancer ──> N × stateless API ──> Postgres (managed)
                                                    │                    │
                                                    └── LISTEN/NOTIFY ───┘
                                                    └── outbox relay ────┘
```

1. **Persistence: Postgres** behind the existing repository ports (`JSONB` snapshot + the derived
   columns the SQLite adapter already indexes). SQLite stays for tests, E2E and local development.
   Depends on #175 (versioned saves) landing first so both engines enforce the same write guarantees.
2. **Realtime: a shared bus** (Postgres `LISTEN/NOTIFY` or Redis pub/sub, chosen in the implementation
   issue) behind `EventPublisher`/`EventSubscriber`, plus a **transactional outbox** so a domain event
   committed with the aggregate is always published, even if the process dies before notifying.
3. **Background work: leased jobs.** Every scheduled job acquires a persisted `JobLease` with a
   per-process owner id and a TTL; the local overlap guard stays as defence in depth. A lease is a
   coordination hint — the work stays idempotent.
4. **Provider/webhook idempotency in the database**: unique provider-event identity and a
   deterministic provider request key; the in-process gateway cache becomes a latency optimization
   only.
5. **Deployment**: N stateless containers, managed Postgres, PWA on a CDN, readiness/liveness on
   `/health`, rolling deploys that drain SSE (#178) and let clients reconnect to another instance.

## Invariants the adapters must keep

- The checkout state machine is the only path to `paid`; `paid` is terminal (#174).
- One active checkout per session; one receipt per checkout.
- Webhook processing is idempotent across processes, not just within one process.
- Every query is store-scoped (`storeId` on every aggregate).
- SSE is at-least-once and unordered across sessions; the PWA re-reads state and tolerates repeats.
- No secret, token, provider key or shopper personal data in logs, metrics or `/health`.

## Phase order and exit criteria

Each phase is a separate issue (#219–#223) and can ship alone:

| Phase | Deliverable | Exit criteria |
|---|---|---|
| 1 | Postgres adapter + migrations (#219) | Contract suite green on Postgres in CI; E2E still on SQLite |
| 2 | Shared realtime bus + outbox (#220) | Webhook on A updates SSE on B; nothing lost across restart |
| 3 | Distributed leases for all jobs (#221) | Two instances never double-run a job or double-poll pey |
| 4 | DB-backed provider/webhook idempotency (#222) | Cross-process duplicate delivery is a documented no-op |
| 5 | Production topology (#223) | N instances on one database; rolling deploy keeps shoppers connected |

Until phase 2 lands, the deployment **must stay at one API instance** (Render blueprint pins
`numInstances: 1`); scaling the replica count without phases 1–4 would silently drop SSE events and
double-run scheduled work.

## Consequences

**Positive**

- Horizontal scale is a composition-root change per phase, not a rewrite: the domain and use cases
  do not move.
- The demo keeps its one-command, no-external-services path.
- Background work, webhooks and SSE become correct with more than one instance, not merely "usually
  fine".

**Negative / risks**

- Operational surface grows: a managed database, connection pooling, an outbox table and its relay.
- Postgres adds network latency to every repository call; the snapshot schema needs index care.
- The outbox is at-least-once: consumers must stay idempotent (the PWA already re-reads state).
- Two engines to keep equivalent (SQLite for tests/dev, Postgres for production) until the test matrix
  runs both; the shared contract suite plus the migration test (#186) are the guard.
- Cost: a managed Postgres is the first paid external dependency.

## Rejected alternatives

- **Stay single-instance.** Cheapest today, but a deploy drops SSE streams, one disk is a single
  point of failure and the API cannot grow past one process. Acceptable for the submission, not for
  a merchant rollout.
- **SQLite on a shared network volume with WAL and multiple processes.** Locking semantics over
  network filesystems are unreliable and `node:sqlite` is synchronous; it would trade a documented
  ceiling for an undocumented failure mode.
- **Move every event to an external broker (Kafka/SQS) now.** More moving parts than the problem
  needs; Postgres `LISTEN/NOTIFY` plus an outbox covers this scale.

## References

- ADR-0003 (SQLite snapshots), ADR-0006 (secret store), ADR-0007 (persistent demo database),
  ADR-0014 (money precision).
- #175, #176, #178, #186, #187, #219, #220, #221, #222, #223.
