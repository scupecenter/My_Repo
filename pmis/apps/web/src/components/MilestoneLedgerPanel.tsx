import { useTranslation } from 'react-i18next';
import { useMilestoneLedgerReconciliation } from '@/api/milestoneLedger';

/** FEAT-01: shows whether every paid milestone really reached the ledger. */
export function MilestoneLedgerPanel() {
  const { t } = useTranslation();
  const q = useMilestoneLedgerReconciliation();
  if (!q.data) return null;
  const d = q.data;
  const problems = d.missing_ledger_rows.length + d.orphan_ledger_rows.length
    + d.amount_mismatches.length;
  return (
    <div className="rounded border border-line p-3" data-testid="milestone-ledger-panel">
      <h4 className="font-semibold">{t('feat01.title')}</h4>
      <p className="text-sm text-mute" data-testid="milestone-ledger-state">
        {d.ok ? t('feat01.ok') : t('feat01.problems', { count: problems })}
      </p>
      {!d.ok && (
        <ul className="text-sm">
          {d.missing_ledger_rows.map((r) => (
            <li key={String(r.ledger_ref)}>{t('feat01.missing')}: {String(r.ledger_ref)} · {String(r.amount)} {String(r.currency)}</li>
          ))}
          {d.orphan_ledger_rows.map((r) => (
            <li key={String(r.entry_ref)}>{t('feat01.orphan')}: {String(r.entry_ref)} · {String(r.amount)} {String(r.currency)}</li>
          ))}
          {d.amount_mismatches.map((r) => (
            <li key={String(r.ledger_ref)}>{t('feat01.mismatch')}: {String(r.ledger_ref)} · {String(r.link_amount)} ≠ {String(r.ledger_amount)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
