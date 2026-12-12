# UX writing guide (PWA copy)

All shopper- and staff-facing text is **Spanish (es-MX)**. This guide is written
in English for contributors; examples are in Spanish.

## Voice

- **Clear before clever.** A shopper reads this standing in an aisle with a
  basket in one hand.
- **Warm and direct**, informal "tú". Friendly, never childish.
- **Mexican, not generic.** Natural local expressions are welcome in moments of
  delight ("¡Listo, al tiro!"), never in errors or money moments.

## Rules

1. Buttons start with a verb and say the outcome: "Pagar $86.50", "Agregar
   producto", "Mostrar comprobante". Never "OK", "Enviar", "Entendido" or
   "Continuar" alone. The dismiss/close action of a notice or sheet names what it
   closes: "Cerrar la ayuda", "Ocultar el aviso".
2. Money always uses the format `$1,234.50` (MXN, two decimals).
3. Errors answer: what happened + what to do now. "No pudimos leer el código.
   Acerca un poco el producto o escríbelo a mano."
4. Never blame the user ("Ingresaste un código inválido" ✗).
5. Payment states are unambiguous: requested, waiting, paid, expired. Name them
   in the UI: "Solicitando el cobro", "Esperando tu pago", "Pagado", "El cobro
   venció". No vague "procesando…" or "en curso" on its own.
6. Max one idea per sentence; headings ≤ 6 words.
7. Use the same label for the same action everywhere: "Intentar de nuevo" (not
   "Reintentar"), "Ir al inicio" (not "Volver al inicio") for home, "Escanear otro
   comprobante" for the next verification.
8. Accessibility: every icon-only control has an accessible name; status changes
   have a text announcement.
9. No English leftovers, no lorem ipsum, no "TODO" in UI.
10. Strings live under `apps/pwa/src/i18n/es-MX/`, grouped by feature, and are imported only
    through `apps/pwa/src/i18n/es-MX.ts` (the single import surface).

## Error states (ADR-0015)

Every error uses the shared system (`apps/pwa/src/app/errors/`); a screen keeps the wording for
its own failures and lets the system decide the recovery, the reference and the supporting UI.

- The state says three things in order: **what happened**, **what to do now**, and (when the
  shopper cannot continue) **how to get help**. One sentence per idea.
- Never a generic system error. If a failure has no screen copy, the shared fallback for its
  kind applies; "algo falló" alone is not an answer.
- Attribute the failure to the right thing: a payment-provider outage is not a wrong phone
  number, and a server error is not the staff member's connection.
- A recovery action is verb-first and names the destination ("Volver a la entrada", "Ir al
  pago"), never "OK".
- Offline copy says what is safe ("tu carrito está guardado en el teléfono") and that the app
  keeps trying.
- The state shows `Código de referencia: ALT-XXXXX`; "Copiar detalles" copies the diagnosis.
  Never put a session id, a phone number, a token or a URL query value in that block.
- A bug (last resort) is honest and calm: "Algo se rompió", what is safe, retry and go home.

## Glossary (use these words, consistently)

| Concept | Use | Avoid |
|---|---|---|
| Shopping basket | carrito | cesta, bolsa |
| Scan | escanear | leer, capturar |
| Digital receipt (exit proof) | comprobante de compra | factura (implies CFDI), ticket, pase de salida |
| Payment request | cobro | solicitud de pago |
| Staff member | personal de apoyo | guardia, vigilante |
| Weighed produce | frutas y verduras a granel | productos pesables |
| Quick check | revisión rápida | inspección, auditoría (in UI) |
| Simulated store or mode | tienda/modo de demostración (the collapsed notice strip says "Modo demostración · pagos simulados") | demo as prose (use demostración) |
| Published test accounts (#399) | cuentas de prueba: the login chip is "Cuentas de prueba" and the landing action is "Probar la demo" | cuentas demo, demo accounts, cuentas de demostración |

`escanear` names the action. `leer` only describes a camera that cannot decode a
barcode/QR: "No pudimos leer el código" is correct; "Lee el código" is not.

## Review checklist (per PR with copy changes)

- [ ] Follows the glossary
- [ ] Buttons are verb-first and specific
- [ ] Errors include a next step
- [ ] Error UI uses the shared system and shows the reference code
- [ ] Read aloud: sounds like a person, not a system
- [ ] Fits on a 360 px wide screen at 200% text size without truncation

### How to check the 200% text size

The design tokens are `rem`-based, so doubling the root font size doubles every
size. In Playwright at 360×780, set
`document.documentElement.style.fontSize = '32px'` (200% of the 16 px default)
and visit the screen. Fail on any visible string that is clipped, ellipsized or
pushed out of reach (`overflow: hidden`, `text-overflow`, `-webkit-line-clamp`,
fixed heights). Report layout fixes outside `i18n/` instead of changing copy to
fit; the copy pass never touches feature CSS.

The privacy notice is legal prose: it follows the glossary and the no-English
rule, but it keeps the legal register instead of the one-idea-per-sentence rule.
