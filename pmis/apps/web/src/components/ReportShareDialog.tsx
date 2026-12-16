import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '@/api/client';
import { useReportShares, useRevokeReportShare, useShareReport, type ReportRunInput, type ReportShareResult } from '@/api/reports';
import { errText, FormDialog } from './FormDialog';
import { useToast } from './Toast';

/**
 * A link with no sign-in to the saved figures of this run (R2-12). Only offered while the switch in Settings > Data > Reports is ON. The link opens a read-only copy
 * as of now, never live data; it stops at its expiry, when revoked, or when the switch goes OFF. The secret is shown once, here, and cannot be shown again.
 */
export function ReportShareDialog({ reportKey, params, open, onClose }: { reportKey: string; params: ReportRunInput; open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const make = useShareReport(), revoke = useRevokeReportShare();
  const list = useReportShares(open);
  const [made, setMade] = useState<ReportShareResult | null>(null);
  const fmt = (v: string) => new Date(v).toLocaleString(i18n.language === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB');
  const url = made ? `${window.location.origin}${API_BASE}${made.path}` : '';
  const close = () => { setMade(null); make.reset(); onClose(); };
  const live = (list.data?.items ?? []).filter((s) => s.report_key === reportKey);
  return (
    <FormDialog open={open} onClose={close} title={t('reportCenter.share_title')} testid="rc-share" withReason={false} busy={make.isPending} submitLabel={t('reportCenter.share_create')}
      error={make.isError ? errText(make.error, t) : null} onSubmit={() => make.mutate({ key: reportKey, input: params }, { onSuccess: (r) => setMade(r) })}>
      <p className="text-sm text-mute">{t('reportCenter.share_hint')}</p>
      {made && (
        <div className="space-y-1" data-testid="rc-share-made">
          <p className="text-sm font-semibold">{t('reportCenter.share_once')}</p>
          <input className="input w-full" aria-label={t('reportCenter.share_title')} readOnly dir="ltr" data-testid="rc-share-url" value={url} onFocus={(e) => e.currentTarget.select()} />
          <p className="text-xs text-mute">{t('reportCenter.share_expires', { when: fmt(made.expires_at) })}</p>
          <button type="button" className="btn" data-testid="rc-share-copy" onClick={() => void navigator.clipboard?.writeText(url).then(() => toast(t('reportCenter.share_copied')))}>{t('reportCenter.share_copy')}</button>
        </div>
      )}
      <div data-testid="rc-share-list">
        <h3 className="text-sm font-semibold">{t('reportCenter.share_list')}</h3>
        {live.length === 0 && <p className="text-sm text-mute">{t('reportCenter.share_none')}</p>}
        <ul className="space-y-1 text-sm">
          {live.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2" data-testid={`rc-share-${s.id}`}>
              <span data-testid={`rc-share-state-${s.id}`}>{t(`reportCenter.share_state_${s.state}`)}</span>
              <span className="text-mute">{t('reportCenter.share_as_of', { when: fmt(s.as_of) })} · {t('reportCenter.share_expires', { when: fmt(s.expires_at) })} · {t('reportCenter.share_opens', { n: s.open_count })}</span>
              {s.state === 'live' && <button type="button" className="btn ms-auto" data-testid={`rc-share-revoke-${s.id}`} disabled={revoke.isPending} onClick={() => revoke.mutate(s.id)}>{t('reportCenter.share_revoke')}</button>}
            </li>
          ))}
        </ul>
      </div>
    </FormDialog>
  );
}
