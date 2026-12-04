import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useScanEverywhereSetting, useSetScanEverywhere } from '@/api/scanEverywhere';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings, Screens (migration 1485, contract 0.15.1485): the global Scan switch. Off by default; while it is on, the top bar shows a
 * Scan button that opens a record from a scanned code (exact match through the shared scanTarget helper). System Admin only; saving needs a reason and step-up.
 */
export function ScanEverywhereSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useScanEverywhereSetting(), set = useSetScanEverywhere();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="scan-everywhere-loading" />;
  const cur = q.data;
  const d = draft ?? cur.enabled;
  const dirty = draft !== null && draft !== cur.enabled;
  return (
    <section className="card space-y-3 p-4" data-testid="page-scan-everywhere">
      <h2 className="font-bold">{t('gscan.settings_title')}</h2>
      <p className="text-sm text-mute">{t('gscan.settings_note')}</p>
      <p className="mono text-xs text-mute" data-testid="scan-everywhere-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="scan-everywhere-enabled" checked={d} onChange={(e) => setDraft(e.target.checked)} />{t('gscan.enabled')}</label>
      <button className="btn btn-accent" data-testid="scan-everywhere-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="scan-everywhere-dialog" title={t('gscan.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, enabled: d }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('gscan.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
