# ADR-0017 — Multi-instance scale-out: server database, shared realtime and leased background work

- **Status:** accepted (2026-12-08); phases 3–4 implemented, phases 1–2 and 5 open
- **Date:** 2026-12-03
- **Issue:** #188, #95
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

### Realtime transport: the options compared (#95)

The bus stays behind `EventPublisher`/`EventSubscriber`, so this is a transport decision, not an
architecture one. The table records what each option buys and what it costs at the scales this
product could plausibly reach (10 / 100 / 1,000 concurrent shopper sessions — a checkout stream
lives for minutes, so those are concurrent connections, not requests). Costs are order-of-magnitude
estimates for a merchant rollout, not quotes, and exclude the API instances and the database that
every option needs anyway.

| Option | Fan-out to every instance | Catch-up after a missed event | Ops surface | Cost order of magnitude | Lock-in |
|---|---|---|---|---|---|
| **A. In-memory bus (today)** | No — same process only | Client re-reads the API | None | None | None |
| **B. Postgres `LISTEN/NOTIFY` + outbox (chosen)** | Yes | No broker replay; outbox relaying and the API read cover it | One listener connection per instance, one outbox table and relay, managed Postgres already required by phase 1 | No new service; the Postgres instance you already pay for (order US$15–30/month for the small managed tiers) | Low — Postgres is a commodity |
| **C. Redis pub/sub or Streams** | Yes | Streams can replay; pub/sub cannot | One more managed service, its secret, connection pool, monitoring | Order US$10–30/month at small tiers plus the ops time | Moderate |
| **D. Supabase Realtime** | Yes | WAL replay | One vendor; the browser subscribes to database rows, so RLS becomes the security boundary and event validation moves out of the API | Included in a Supabase plan (order US$20–25/month) | High |
| **E. Pusher / Ably** | Yes | Short vendor-side replay | One vendor; API stays the only writer | Per-connection pricing; at 1,000 concurrent connections order US$100+/month — check current pricing | High |
| **F. Firebase** | Yes | Listener snapshots | One vendor; weaker relational guarantees for carts and checkouts | Usage-based, comparable to E at scale | High |

**Why B.** Our events are small (a few hundred bytes, far below the 8 kB `NOTIFY` limit), publish
rates are checkout-scale (tens to hundreds per minute), and the API read is already the source of
truth, so a missed notification self-heals through the PWA's polling fallback. A dedicated listener
connection per instance is affordable at N ≤ 10. `LISTEN/NOTIFY` also keeps the deployment to the
services phase 1 already requires, which matters while the team is one person and the demo must stay
one command.

**When to revisit.** If a future screen needs broker replay (long-lived live dashboards, staff
events that must not be re-derived), migrate the transport to Redis Streams. The outbox and the port
are designed so that is an adapter swap, not a rewrite. If Supabase Realtime or Firebase is ever
chosen, two conditions hold: every write still goes through the API, and the subscription stays
behind our port — RLS never becomes the place where domain rules live.

## Invariants the adapters must keep

- The checkout state machine is the only path to `paid`; `paid` is terminal (#174).
- One active checkout per session; one receipt per checkout.
- Webhook processing is idempotent across processes, not just within one process.
- Every query is store-scoped (`storeId` on every aggregate).
- SSE is at-least-once and unordered across sessions; the PWA re-reads state and tolerates repeats.
- No secret, token, provider key or shopper personal data in logs, metrics or `/health`.

## Phase order and exit criteria

Each phase is a separate issue (#219–#223) and can ship alone:

| Phase | Deliverable | Exit criteria | State (2026-12-08) |
|---|---|---|---|
| 1 | Postgres adapter + migrations (#219) | Contract suite green on Postgres in CI; E2E still on SQLite | Open — needs a managed database first |
| 2 | Shared realtime bus + outbox (#220) | Webhook on A updates SSE on B; nothing lost across restart | Open — needs phase 1's database |
| 3 | Distributed leases for all jobs (#221) | Two instances never double-run a job or double-poll pey | Implemented; leases still on the SQLite adapter |
| 4 | DB-backed provider/webhook idempotency (#222) | Cross-process duplicate delivery is a documented no-op | Implemented; delivery identity persisted per store |
| 5 | Production topology (#223) | N instances on one database; rolling deploy keeps shoppers connected | Open — deployment stays single-instance |

Until phases 1, 2 and 5 land, the deployment **must stay at one API instance**. The Render
blueprint pins `numInstances: 1`; raising it would serve SSE from one process only (phase 2 missing)
and put two writers on one SQLite file (phase 1 missing), while the work that is already
cross-instance safe (leases, webhook identity) does not remove that ceiling. Phases 3–4 are merged
so the job and webhook invariants are already correct with more than one instance; the database and
the stream are still per-process.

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
