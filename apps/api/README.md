# @al-tiro/api

HTTP API for shopping sessions, checkout and CoDi payments through pey. Hexagonal layout:

```
src/
├─ application/   use cases and ports (interfaces) — no adapters allowed
├─ adapters/      http, payments (pey, fake), persistence, realtime, system
└─ main/          config, composition root (the only wiring point), server entry
test/integration/ HTTP-level tests through the composition root
```

## Run

```bash
npm run dev:api            # from the root; reads ../../.env if present
curl localhost:3000/health
```

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `ADAPTERS` | `fake` | `fake` \| `sandbox` \| `production` adapter family |

## Test

```bash
npm run test:unit          # unit tests next to the code
npm run test:integration   # HTTP tests with fake adapters
```
