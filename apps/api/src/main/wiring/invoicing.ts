import { FakeInvoicingGateway } from '../../adapters/invoicing/fake-invoicing-gateway.js';
import type { InvoicingGateway } from '../../application/ports/invoicing-gateway.js';
import { IssueGlobalInvoices } from '../../application/use-cases/invoicing/issue-global-invoices.js';
import type { AppConfig } from '../config.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

/**
 * CFDI invoicing (#121, ADR-0013). No PAC is chosen yet (#132), so the only adapter is the
 * simulated one; with `INVOICING_PROVIDER=off` (the default) nothing can issue a CFDI.
 */
export interface Invoicing {
  /** `null` when invoicing is off: every use case must refuse to stamp. */
  readonly gateway: InvoicingGateway | null;
  /** Hourly global-invoice stamping; `null` without a PAC. */
  readonly issueGlobalInvoices: IssueGlobalInvoices | null;
}

export interface InvoicingDeps {
  readonly config: AppConfig;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
}

export function wireInvoicing({ config, runtime, persistence }: InvoicingDeps): Invoicing {
  const { clock, ids, logger } = runtime;
  const gateway: InvoicingGateway | null =
    config.invoicingProvider === 'fake' ? new FakeInvoicingGateway({ clock, ids }) : null;
  // Global invoices ride on the hourly maintenance run (#125); nothing to stamp without a PAC.
  return {
    gateway,
    issueGlobalInvoices:
      gateway === null
        ? null
        : new IssueGlobalInvoices({
            stores: persistence.repositories.stores,
            receipts: persistence.repositories.receipts,
            catalog: persistence.repositories.catalog,
            globalInvoices: persistence.repositories.globalInvoices,
            leases: persistence.repositories.jobLeases,
            invoicing: gateway,
            clock,
            // The same process-wide instance id the scheduler leases its jobs with (#221).
            instanceId: runtime.instanceId,
            logger,
          }),
  };
}
