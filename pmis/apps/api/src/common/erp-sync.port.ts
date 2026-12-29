/** Result of one ERP sync run, as the link pull/reconciliation caller finishes on it. */
export interface ErpSyncRunResult {
  provider: string;
  protocol: string;
  fetched: number;
  stored: number;
  skipped: number;
  conflicts: number;
  /** Named failure of the run, or null. Callers finish on this, never on counts. */
  error: string | null;
}

/**
 * The one door other modules use to run the ERP sync engine, bound to
 * ErpSyncService in erp-sync.providers.ts. Callers depend on this contract
 * in common/, never on the erp-sync module itself.
 */
export abstract class ErpSyncPort {
  abstract sync(job?: boolean, pullOnly?: boolean): Promise<ErpSyncRunResult>;
}
