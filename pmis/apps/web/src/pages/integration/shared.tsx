import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationLinks } from '@/api/integrations';

/** The link filter shared by the ops screens: every link, or one. */
export function LinkFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const links = useIntegrationLinks();
  return (
    <select className="input" data-testid="integration-filter-link" value={value} onChange={(e) => onChange(e.target.value)} aria-label={t('integration.filter_link')}>
      <option value="">{t('integration.all_links')}</option>
      {(links.data?.items ?? []).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
    </select>
  );
}

/** Every admin change asks a reason (the settings change log rule). Small inline dialog for the ops actions. */
export function ReasonDialog({ open, title, onConfirm, onClose, busy, children }: { open: boolean; title: string; onConfirm: (reason: string) => void; onClose: () => void; busy?: boolean; children?: ReactNode }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" role="dialog" aria-modal="true" data-testid="reason-dialog">
      <div className="card w-full max-w-md space-y-3 p-4">
        <h2 className="font-bold">{title}</h2>
        {children}
        <label className="block text-sm">
          <span className="text-mute">{t('integration.reason')}</span>
          <input className="input mt-1 w-full" data-testid="reason-input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-accent" data-testid="reason-confirm" disabled={busy || reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>{t('integration.apply')}</button>
        </div>
      </div>
    </div>
  );
}

export const fmtTs = (iso: string | null | undefined) => (iso ? iso.replace('T', ' ').slice(0, 16) : '-');
