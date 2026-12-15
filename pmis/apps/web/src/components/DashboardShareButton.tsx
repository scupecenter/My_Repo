/**
 * The create-a-share-link button and the shareable dashboard parameters,
 * in their own module so the Dashboard page can import the button without
 * importing DashboardShare, which renders the Dashboard for a shared link
 * (dependency cycle components/DashboardShare -> pages/Dashboard ->
 * components/DashboardShare, reported by the dependency graph in #3542).
 * Moved unchanged from DashboardShare.tsx, which re-exports them.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Share2 } from 'lucide-react';
import { useCreateShareLink } from '@/api/dashboardShares';
import { useToast } from '@/components/Toast';

/** The GET /dashboard parameters a share link may carry (contract 0.15.402). */
const SHARE_KEYS = ['ref_date', 'region_id', 'cluster_code', 'scenario', 'stream', 'view', 'exclude_overrides'] as const;

export const shareParamsOf = (sp: URLSearchParams): Record<string, string> =>
  Object.fromEntries(SHARE_KEYS.map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v !== ''));

/** Create-a-link dialog on the dashboard toolbar (owner decision 2026-11-26 00:51): the link opens the same view, read-only, after the opener's own sign-in. */
export function ShareDashboardButton({ sp, inMenu = false }: { sp: URLSearchParams; inMenu?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateShareLink();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState('');
  const [made, setMade] = useState<{ url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const params = shareParamsOf(sp);

  const close = () => { setOpen(false); setMade(null); setLabel(''); setReason(''); setDays(30); };
  const submit = () => {
    create.mutate(
      { label: label.trim() || undefined, params, days, reason: reason.trim() },
      {
        onSuccess: (r) => setMade({ url: `${window.location.origin}${r.path}` }),
        onError: () => toast(t('dashshare.create_failed')),
      },
    );
  };

  return (
    <>
      <button className={inMenu ? "btn justify-start" : "btn"} data-testid="dash-share-link" onClick={() => setOpen(true)}>
        <Share2 size={16} />
        {t('dashshare.share')}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={t('dashshare.share')} data-testid="dashshare-dialog">
          <div className="card w-full max-w-md space-y-3 p-4">
            <h2 className="text-lg font-semibold">{t('dashshare.title')}</h2>
            <p className="text-sm text-mute">{t('dashshare.hint')}</p>
            {!made ? (
              <>
                <label className="block text-sm font-semibold" htmlFor="dsh-label">{t('dashshare.label')}
                  <input id="dsh-label" data-testid="dashshare-label" className="input mt-1 w-full" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('dashshare.label_ph')} />
                </label>
                <label className="block text-sm font-semibold" htmlFor="dsh-days">{t('dashshare.days')}
                  <select id="dsh-days" data-testid="dashshare-days" className="input mt-1 w-full" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                    {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{t('dashshare.days_n', { n: d })}</option>)}
                  </select>
                </label>
                <label className="block text-sm font-semibold" htmlFor="dsh-reason">{t('dashshare.reason')}
                  <input id="dsh-reason" data-testid="dashshare-reason" className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
                <div className="flex justify-end gap-2">
                  <button className="btn" data-testid="dashshare-cancel" onClick={close}>{t('common.cancel')}</button>
                  <button className="btn btn-primary" data-testid="dashshare-create" disabled={reason.trim().length < 3 || create.isPending} onClick={submit}>{t('dashshare.create')}</button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <input className="input w-full" dir="ltr" readOnly value={made.url} data-testid="dashshare-url" onFocus={(e) => e.target.select()} />
                  <button
                    className="btn" data-testid="dashshare-copy" aria-label={t('dashshare.copy')}
                    onClick={() => void navigator.clipboard?.writeText(made.url).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); })}
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                  </button>
                </div>
                <p className="text-sm text-mute">{t('dashshare.made_hint')}</p>
                <div className="flex justify-end"><button className="btn" data-testid="dashshare-done" onClick={close}>{t('common.close')}</button></div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
