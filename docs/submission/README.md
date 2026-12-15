# Submission package

Everything the Hackatón México 2026 portal asks for, in one place. The two texts that go into the
portal are in **Spanish** (they are read by the judges); this index is for the team.

Official close: **Dec 15, 23:59 Hora Oficial** (Postulación and Entrega close together; checked
against <https://hackatonmexico.com/reglas> on 2026-12-14).

| Deliverable | File | Limit | Status |
|---|---|---|---|
| Description | [`descripcion.md`](descripcion.md) | ≤ 500 words | **494 words** (`wc -w`) |
| Test instructions | [`instrucciones-de-prueba.md`](instrucciones-de-prueba.md) | ≤ 1000 words | **988 words** (`wc -w`) |
| Declaration of prior and third-party work | [`../../DECLARACION.md`](../../DECLARACION.md) | — | Complete: runtime, data, development tooling, video |
| Team list and contact | [`equipo.md`](equipo.md) | — | **Names written: Katia Rodríguez García and Esteban Cardona Álvarez**; roles and contact [pendiente] |
| Repository access for judges | <https://github.com/Ouraborus/al-tiro> | — | Public: no invitation needed |
| Public demo | <https://al-tiro.onrender.com> (real: `/s/kati`, the team's store registered at `/alta`; simulated: `/s/demo`) | — | Live |
| Video ≤ 3 min | [Landing page](https://al-tiro.onrender.com) · [video file](https://al-tiro.onrender.com/media/landing/al-tiro.mp4) | ≤ 3 min | **Ready: 155.3 s (`ffprobe`), 1280×720, with audio; public on the landing page**; YouTube upload pending (#29, #208) |
| Real CoDi charge | [`../evidence/production-test.md`](../evidence/production-test.md) | — | **Six real charges: five Kati MXN 0.01 + one MXN 1.00**; staff verification in the video; Kati pey transaction ids [pendiente] (#23) |

## How to verify the word counts

```bash
cd docs/submission
wc -w descripcion.md instrucciones-de-prueba.md
```

`wc -w` counts the whole file, headings, tables, URLs and code included.

## Before submitting

- [ ] Complete roles and contact in `equipo.md` and confirm the member list matches the portal.
- [ ] Upload the video to YouTube and add its link to the description page and the portal (#29, #208).
- [ ] Record the pey transaction ids of the Kati charges and an expired-request capture (#23); the six
      real charges and the staff verification are in the evidence file.
- [x] Repository is public, so the judges have read access (no invitation needed).
- [ ] Run [`../HACKATHON_CONSTRAINTS.md`](../HACKATHON_CONSTRAINTS.md) checklist one last time.
- [ ] Deliver in the portal **before Dec 15, 23:59**; the original internal target was Dec 10.

## Things the description deliberately does not claim

No partnership with Tiendas 3B, pey or Banco de México; no measured conversion; no CFDI issuance; no
MCP server in the description (phase 1 exists in `apps/mcp` as a local stdio server, not part of the live demo). Every number in the description is sourced in
[`../IMPACT.md`](../IMPACT.md); Al Tiro publishes no savings estimate.
