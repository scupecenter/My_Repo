import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLogRetentionOverview, useSetMailOutboxRetention } from '@/api/logRetention';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Data > Log retention (Settings deep review item 27, contract 0.15.3272, System Admin only). Every non-security log with its retention
 * window in one place. Only the mail outbox is edited here (it had no editor before); the recycle bin is edited in Settings > Registers > Recycle bin,
 * the inbox in Settings > Alerts > Policy and the System Log in Security > Retention. The who-viewed log stays 10 years with the Audit Log (read only),
 * and a browser push is a transient signal, not a log.
 */
export function LogRetentionOverview() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useLogRetentionOverview();
  const setRet = useSetMailOutboxRetention();
  const [editDays, setEditDays] = useState<string | null>(null);
  const d = q.data;
  if (!d) return <section className="card p-4" data-testid="page-log-retention"><QueryFallback queries={[q]} testid="lret-loading" /></section>;
  const rows: { key: string; window: string; editor: 'mail' | 'recycle' | 'inbox' | 'system' | 'none'; note: string }[] = [
    { key: 'recycle_bin', window: t('logRet.days', { count: d.recycle_bin_days }), editor: 'recycle', note: t('logRet.recycle_note') },
    { key: 'view_log', window: t('logRet.years', { count: d.view_log_years }), editor: 'none', note: t('logRet.view_note') },
    { key: 'inbox', window: t('logRet.days', { count: d.inbox_days }), editor: 'inbox', note: t('logRet.inbox_note') },
    { key: 'mail_outbox', window: t('logRet.days', { count: d.mail_outbox_days }), editor: 'mail', note: t('logRet.mail_note') },
    { key: 'system_log', window: t('logRet.days', { count: d.system_log_days }), editor: 'system', note: t('logRet.system_note') },
    { key: 'push', window: t('logRet.push_window'), editor: 'none', note: t('logRet.push_note', { count: d.push_subscription_failures }) },
  ];
  return (
    <section className="card space-y-3 p-4" data-testid="page-log-retention">
      <h2 className="font-bold">{t('logRet.title')}</h2>
      <p className="text-sm text-mute">{t('logRet.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="lret-table">
          <thead><tr className="text-start text-xs text-mute"><th className="p-1 text-start">{t('logRet.log')}</th><th className="p-1 text-start">{t('logRet.window')}</th><th className="p-1 text-start">{t('logRet.what')}</th><th className="p-1 text-start">{t('logRet.edited')}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line" data-testid={`lret-row-${r.key}`}>
                <td className="p-1 font-semibold">{t(`logRet.name_${r.key}`)}</td>
                <td className="p-1" data-testid={`lret-window-${r.key}`}>{r.window}</td>
                <td className="p-1 text-mute">{r.note}</td>
                <td className="p-1" data-testid={`lret-editor-${r.key}`}>
                  {r.editor === 'mail' && <button type="button" className="btn" onClick={() => setEditDays(String(d.mail_outbox_days))} data-testid="lret-edit-mail">{t('logRet.edit')}</button>}
                  {r.editor === 'recycle' && <Link className="link" to="/admin/settings/registers/recycle">{t('logRet.in_recycle')}</Link>}
                  {r.editor === 'inbox' && <Link className="link" to="/admin/settings/alerts/policy">{t('logRet.in_policy')}</Link>}
                  {r.editor === 'system' && <Link className="link" to="/admin/settings/security/retention">{t('logRet.in_security')}</Link>}
                  {r.editor === 'none' && <span className="text-mute">{t('logRet.read_only')}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <FormDialog open={editDays !== null} onClose={() => setEditDays(null)} title={t('logRet.edit_mail_title')} testid="lret-mail-dialog"
        busy={setRet.isPending} error={setRet.error ? errText(setRet.error, t) : null}
        onSubmit={(reason) => setRet.mutate({ version: d.mail_outbox_version, body: { retention_days: Number(editDays), reason } }, { onSuccess: () => { toast(t('settings.audited')); setEditDays(null); } })}>
        <label className="flex items-center gap-2 text-sm">{t('logRet.days_label')}
          <input className="input w-24" type="number" min={7} max={365} value={editDays ?? ''} onChange={(e) => setEditDays(e.target.value)} data-testid="lret-days" />
        </label>
        <p className="text-xs text-mute">{t('logRet.range', { min: 7, max: 365 })}</p>
      </FormDialog>
    </section>
  );
}
