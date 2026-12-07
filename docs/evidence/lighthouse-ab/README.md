# Matched A/B: entry CSS inlined (#263)

Two Lighthouse sweeps of the landing screen `/` with the harness profile
(`docs/PERFORMANCE.md`: Lighthouse 12.8.2, mobile, 4× CPU slowdown, simulated Slow 4G), three
runs each, on the same machine and origin. The only difference is the `apps/pwa/vite.config.ts`
plugin:

- `without-inline/` — `main`'s config: the entry CSS is emitted as `assets/main-*.css` and linked
  from `index.html`, so first paint waits for it.
- `inlined/` — the #263 plugin: the same CSS sits inside a `<style>` element and there is no CSS
  request.

The machine was busy (1-minute load 46–94, recorded per run in `meta.json`), so these are
contended upper bounds and the LCP delta is noise-dominated.

| Build | FCP (median) | LCP (median) | TBT | Performance |
|---|---|---|---|---|
| without-inline | 1785 ms | 2189 ms | 75 ms | 97 |
| inlined | 1592 ms | 2175 ms | 121 ms | 97 |

The stylesheet request was worth **~200 ms of FCP**. LCP barely moves: the screen still cannot
paint until the entry JS has run and the screen's feature chunk has loaded, and the pessimism
Lighthouse applies to the LCP graph also counts the webfonts.

Each folder has the trimmed LHRs (`run1..3.json`) and `meta.json` with the per-run load average,
FCP, LCP, TBT and LCP element. The full 17-screen sweep for the inlined build is in
[`../lighthouse/summary.json`](../lighthouse/summary.json).

Reproduce with the server already serving the built PWA on `http://localhost:3000`:
`node docs/evidence/lighthouse-ab/run-ab.mjs <out-dir>` (add a comma-separated blocked-URL list as
the second argument and a run count as the third; `lighthouse@12.8.2` is extra tooling, see
`../audit-harness.mjs`).
