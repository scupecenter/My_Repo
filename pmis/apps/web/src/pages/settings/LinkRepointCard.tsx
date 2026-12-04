import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { previewLinkRepoint, useApplyLinkRepoint, useLinkRepointLog, useRestoreLinkRepoint, type LinkRepointPreview } from '@/api/registerLinks';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * Settings > Register links > Re-point merged links (migration 1662). The System Admin previews what would change for one merged duplicate, applies exactly the previewed count with a reason, and can restore a batch.
 * Only the current version of a record's link field is rewritten; every change is in the log. The API refuses everyone else, so a non-admin sees the card with its actions refused.
 */
export function LinkRepointCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const log = useLinkRepointLog();
  const apply = useApplyLinkRepoint();
  const restore = useRestoreLinkRepoint();
  const [f, setF] = useState({ register: '', duplicate: '' });
  const [pv, setPv] = useState<LinkRepointPreview | null>(null);
  const [dlg, setDlg] = useState<{ k: 'apply' } | { k: 'restore'; id: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const close = () => { setDlg(null); setErr(null); };
  const doPreview = async () => {
    setErr(null); setPv(null);
    try { setPv(await previewLinkRepoint(f.register.trim(), f.duplicate.trim())); } catch (e) { setErr(errText(e, t)); }
  };
  if (log.isError) return null;
  return (
    <div className="card space-y-3 p-4" data-testid="link-repoint-card">
      <h2 className="font-bold">{t('repoint.title')}</h2>
      <p className="text-sm text-mute">{t('repoint.note')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <input className="input" data-testid="repoint-register" aria-label={t('repoint.register')} placeholder={t('repoint.register')} value={f.register} onChange={(e) => setF({ ...f, register: e.target.value })} />
        <input className="input" data-testid="repoint-duplicate" aria-label={t('repoint.duplicate')} placeholder={t('repoint.duplicate')} value={f.duplicate} onChange={(e) => setF({ ...f, duplicate: e.target.value })} />
        <button type="button" className="btn" data-testid="repoint-preview" disabled={!f.register.trim() || !f.duplicate.trim()} onClick={() => void doPreview()}>{t('repoint.preview')}</button>
      </div>
      {err && !dlg && <p className="text-sm text-danger" role="alert" data-testid="repoint-error">{err}</p>}
      {pv && (
        <div data-testid="repoint-preview-result" className="space-y-2 text-sm">
          {pv.ok ? <p>{t('repoint.would_change', { count: pv.count })}</p> : <p data-testid="repoint-refused">{t('repoint.refused', { code: pv.code ?? '' })}</p>}
          {pv.ok && pv.count > 0 && <button type="button" className="btn" data-testid="repoint-apply" onClick={() => setDlg({ k: 'apply' })}>{t('repoint.apply')}</button>}
        </div>
      )}
      <h3 className="font-semibold">{t('repoint.log')}</h3>
      {!(log.data?.batches.length) ? <p className="text-sm text-mute" data-testid="repoint-empty">{t('repoint.empty')}</p> : (
        <ul className="space-y-1 text-sm">
          {log.data.batches.map((b) => (
            <li key={b.batch_id} className="flex flex-wrap items-center gap-2" data-testid={`repoint-batch-${b.batch_id}`}>
              <span>{new Date(b.done_at).toLocaleString()}</span><code>{b.register}</code><span>{t('repoint.batch_counts', { changed: b.changed, restored: b.restored })}</span><span className="text-mute">{b.reason}</span>
              {b.restored < b.changed && <button type="button" className="btn ms-auto" data-testid={`repoint-restore-${b.batch_id}`} onClick={() => setDlg({ k: 'restore', id: b.batch_id })}>{t('repoint.restore')}</button>}
            </li>
          ))}
        </ul>
      )}
      <FormDialog inline open={dlg?.k === 'apply'} onClose={close} testid="repoint-apply-dialog" title={t('repoint.apply_title')} error={err} busy={apply.isPending}
        onSubmit={(reason) => {
          if (!pv) return;
          apply.mutateAsync({ register: pv.register, duplicate: pv.duplicate, expected: pv.count, reason })
            .then((r) => { toast(t('repoint.applied', { count: r.changed })); setPv(null); close(); }).catch((e) => setErr(errText(e, t)));
        }}><p className="text-sm">{t('repoint.would_change', { count: pv?.count ?? 0 })}</p></FormDialog>
      <FormDialog inline open={dlg?.k === 'restore'} onClose={close} testid="repoint-restore-dialog" title={t('repoint.restore_title')} error={err} busy={restore.isPending}
        onSubmit={(reason) => {
          if (dlg?.k !== 'restore') return;
          restore.mutateAsync({ batch_id: dlg.id, reason }).then((r) => { toast(t('repoint.restored', { count: r.restored, skipped: r.skipped })); close(); }).catch((e) => setErr(errText(e, t)));
        }} />
    </div>
  );
}
