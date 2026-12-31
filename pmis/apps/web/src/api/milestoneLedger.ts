import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** FEAT-01: payment-milestone ledger reconciliation (links vs ledger rows). */
export interface MilestoneLedgerReconciliation {
  ok: boolean;
  missing_ledger_rows: Array<Record<string, unknown>>;
  orphan_ledger_rows: Array<Record<string, unknown>>;
  amount_mismatches: Array<Record<string, unknown>>;
  checked_at: string;
}

export const useMilestoneLedgerReconciliation = () =>
  useQuery({
    queryKey: ['milestoneLedgerReconciliation'],
    retry: false,
    queryFn: () =>
      api.get<MilestoneLedgerReconciliation>('/pmo-finance/payment-milestones/ledger-reconciliation'),
  });
