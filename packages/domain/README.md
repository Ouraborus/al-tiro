# @al-tiro/domain

Pure business core: value objects (`Money`, `Barcode`), aggregates (`Cart`, `Checkout`),
policies (`AuditPolicy`) and domain events.

- **No dependencies**: no third-party packages, no Node.js modules, no I/O. ESLint rejects them.
- Time, ids and randomness arrive through injected ports.
- Model implemented in issue #5.

```bash
npm run test:unit   # from the repository root
```
