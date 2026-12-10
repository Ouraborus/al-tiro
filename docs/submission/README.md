# Submission package

Everything the Hackatón México 2026 portal asks for, in one place. The two texts that go into the
portal are in **Spanish** (they are read by the judges); this index is for the team.

| Deliverable | File | Limit | Status |
|---|---|---|---|
| Description | [`descripcion.md`](descripcion.md) | ≤ 500 words | **490 words** (strict count) |
| Test instructions | [`instrucciones-de-prueba.md`](instrucciones-de-prueba.md) | ≤ 1000 words | **1000 words** (strict count) |
| Declaration of prior and third-party work | [`../../DECLARACION.md`](../../DECLARACION.md) | — | Complete: runtime, data, tooling |
| Team list and contact | [`equipo.md`](equipo.md) | — | **Pending: names and contact** |
| Repository access for judges | <https://github.com/Ouraborus/al-tiro> | — | Public: no invitation needed |
| Public demo | <https://al-tiro.onrender.com> (real: `/s/katia`, the team's store registered at `/alta`; simulated: `/s/demo`) | — | Live |
| Video ≤ 3 min | — | ≤ 3 min | Pending (#29) |
| Real CoDi charge | [`../evidence/production-test.md`](../evidence/production-test.md) | — | 1 of 3 (#23) |

## How to verify the word counts

```bash
cd docs/submission
node -e 'const t=require("fs").readFileSync("descripcion.md","utf8")
  .replace(/^#.*$/gm,"").replace(/[|*`#>_]/g," ").replace(/\(([^)]*)\)/g," ");
  console.log(t.split(/\s+/).filter(Boolean).length)'
```

The same command with `instrucciones-de-prueba.md` prints its count. Both are measured **strictly**
(tables, URLs and code included), so the portal's own counter will come out lower, never higher.

## Before submitting

- [ ] Fill `equipo.md` (names, roles, contact) and confirm the member list matches the portal.
- [ ] Publish the video (#29) and add its link to the description page and the portal.
- [ ] Two more real charges and one expired request (#23), then update the evidence file.
- [x] Repository is public, so the judges have read access (no invitation needed).
- [ ] Run [`../HACKATHON_CONSTRAINTS.md`](../HACKATHON_CONSTRAINTS.md) checklist one last time.
- [ ] Apply in the portal **before Dec 10, 23:59**; the internal target is Dec 10.

## Things the description deliberately does not claim

No partnership with Tiendas 3B, pey or Banco de México; no measured conversion; no CFDI issuance; no
MCP server (not built yet). Every number is either sourced or labelled as a model in
[`../IMPACT.md`](../IMPACT.md).
