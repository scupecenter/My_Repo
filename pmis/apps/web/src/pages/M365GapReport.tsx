import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useM365GapReport, useM365GapReportSettings, useSaveM365GapReportSettings, useSetM365GapItem, type M365GapItem, type M365GapReportSettings } from '@/api/admin';
import { errText, FormDialog } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * REP2-F1: the M365 gap report. The list is computed LIVE from the M365 settings and the item statuses, so the page never shows a stale gap: a gap
 * clears the moment its setting is fixed, and a resolved gap comes back the moment its setting breaks again. The status workflow (open /
 * investigating / resolved) needs the settings-edit right, a reason and a step-up, and is audited; reopening a gap notifies the System Admins.
 */
export function M365GapReport() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const q = useM365GapReport(true);
  const [dlg, setDlg] = useState<M365GapItem | null>(null);
  const d = q.data;
  if (!d) return <div data-testid="page-m365-gap"><PageHeader title={t('m365gap.title')} subtitle={t('m365gap.subtitle')} /><QueryFallback queries={[q]} testid="m365-gap-loading" /></div>;
  const s = d.summary;
  return (
    <div data-testid="page-m365-gap" className="space-y-4">
      <PageHeader title={t('m365gap.title')} subtitle={t('m365gap.subtitle')} />
      <div className="flex flex-wrap gap-2" data-testid="m365-gap-summary">
        <span className="chip">{t('m365gap.detected', { count: s.detected, total: s.total })}</span>
        <span className="chip">{t('m365gap.open', { count: s.open })}</span>
        <span className="chip">{t('m365gap.investigating', { count: s.investigating })}</span>
        <span className="chip">{t('m365gap.resolved', { count: s.resolved })}</span>
      </div>
      <section className="card space-y-2 p-4" aria-label={t('m365gap.sso_state')}>
        <h2 className="text-sm font-bold">{t('m365gap.sso_state')}</h2>
        <p className="text-sm" data-testid="m365-gap-sso">
          {t('m365gap.sso_line', {
            enabled: d.sso.enabled ? t('common.yes') : t('common.no'),
            tenant: d.sso.tenant_set ? t('common.yes') : t('common.no'),
            oidc: d.sso.oidc_enabled ? t('common.yes') : t('common.no'),
            saml: d.sso.saml_enabled ? t('common.yes') : t('common.no'),
            scim: d.sso.scim_enabled ? t('common.yes') : t('common.no'),
            jit: d.sso.jit_provision ? t('common.yes') : t('common.no'),
            domains: d.sso.allowed_domains.length ? d.sso.allowed_domains.join(', ') : t('m365gap.unset'),
          })}
        </p>
      </section>
      {!d.items.length ? <EmptyState title={t('m365gap.empty')} /> : (
        <div className="overflow-auto rounded border border-line" data-testid="m365-gap-table-wrap">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line text-start">
              <th className="p-2 text-start">{t('m365gap.gap')}</th><th className="p-2 text-start">{t('m365gap.area')}</th>
              <th className="p-2 text-start">{t('m365gap.severity')}</th><th className="p-2 text-start">{t('m365gap.detected_col')}</th>
              <th className="p-2 text-start">{t('m365gap.status')}</th><th className="p-2 text-start">{t('m365gap.carrier')}</th>
              <th className="p-2" />
            </tr></thead>
            <tbody>
              {d.items.map((g) => (
                <tr key={g.key} className="border-b border-line align-top" data-testid={`m365-gap-${g.key}`}>
                  <td className="p-2"><p className="font-semibold">{ar && g.title_ar ? g.title_ar : g.title_en}</p>
                    <p className="text-mute">{ar && g.detail_ar ? g.detail_ar : g.detail_en}</p>
                    {g.status_note && <p className="text-xs text-mute">{g.status_note}</p>}</td>
                  <td className="p-2">{t(`m365gap.area_${g.area}`)}</td>
                  <td className="p-2">{t(`m365gap.sev_${g.severity}`)}</td>
                  <td className="p-2">{g.detected ? t('common.yes') : t('common.no')}</td>
                  <td className="p-2"><span className="chip">{t(`m365gap.st_${g.status}`)}</span></td>
                  <td className="p-2">{g.carrier_ref ?? '—'}</td>
                  <td className="p-2 text-end"><button type="button" className="btn" data-testid={`m365-gap-edit-${g.key}`} onClick={() => setDlg(g)}>{t('m365gap.change_status')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-mute">{t('m365gap.live_note')}</p>
      <GapSettings />
      {dlg && <GapStatusDialog item={dlg} version={d.version} onClose={() => setDlg(null)} />}
    </div>
  );
}

/** The status workflow dialog: a new status, a note and a reason (step-up, audited). */
function GapStatusDialog({ item, version, onClose }: { item: M365GapItem; version: number; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [status, setStatus] = useState<M365GapItem['status']>(item.status);
  const [note, setNote] = useState(item.status_note ?? '');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useSetM365GapItem();
  const submit = () => {
    setErr(null);
    m.mutate({ key: item.key, status, note: note.trim(), version, reason: reason.trim() },
      { onSuccess: () => { toast(t('m365gap.saved')); onClose(); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <FormDialog open onClose={onClose} testid="m365-gap-dialog" title={t('m365gap.change_title', { key: item.key })}
      disabled={!note.trim() || !reason.trim() || m.isPending} busy={m.isPending} error={err} onSubmit={submit}>
      <label className="block text-sm font-semibold">{t('m365gap.status')}
        <select className="input mt-1 w-full" value={status} onChange={(e) => setStatus(e.target.value as M365GapItem['status'])} data-testid="m365-gap-status">
          <option value="open">{t('m365gap.st_open')}</option><option value="investigating">{t('m365gap.st_investigating')}</option><option value="resolved">{t('m365gap.st_resolved')}</option>
        </select>
      </label>
      <label className="mt-3 block text-sm font-semibold">{t('m365gap.note')}
        <textarea className="input mt-1 w-full" maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-testid="m365-gap-note" />
      </label>
      <label className="mt-3 block text-sm font-semibold">{t('common.reason')}
        <input className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="m365-gap-reason" />
      </label>
    </FormDialog>
  );
}

/** The report settings (review cadence, reopen notice). Shown only to readers of the settings screen; System Admin only to save. */
function GapSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useM365GapReportSettings(true);
  const [form, setForm] = useState<M365GapReportSettings | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const m = useSaveM365GapReportSettings();
  const d = q.data;
  const cur = form ?? d;
  if (!cur) return q.isError ? null : <QueryFallback queries={[q]} testid="m365-gap-settings-loading" />;
  const save = () => {
    setErr(null);
    m.mutate({ version: cur.version, body: { enabled: cur.enabled, review_cadence_days: cur.review_cadence_days, notify_on_new_gap: cur.notify_on_new_gap, reason: reason.trim() } },
      { onSuccess: () => { toast(t('m365gap.settings_saved')); setForm(null); setReason(''); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <section className="card space-y-3 p-4" aria-label={t('m365gap.settings_title')} data-testid="m365-gap-settings">
      <h2 className="text-sm font-bold">{t('m365gap.settings_title')}</h2>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.enabled} onChange={(e) => setForm({ ...cur, enabled: e.target.checked })} data-testid="m365-gap-enabled" />{t('m365gap.enabled')}</label>
        <label className="flex items-center gap-1">{t('m365gap.cadence')}
          <input type="number" className="input w-20" min={1} max={365} value={cur.review_cadence_days} onChange={(e) => setForm({ ...cur, review_cadence_days: Number(e.target.value) })} data-testid="m365-gap-cadence" />
          {t('m365gap.days')}</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={cur.notify_on_new_gap} onChange={(e) => setForm({ ...cur, notify_on_new_gap: e.target.checked })} data-testid="m365-gap-notify" />{t('m365gap.notify')}</label>
      </div>
      <label className="block text-sm font-semibold">{t('common.reason')}
        <input className="input mt-1 w-full" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="m365-gap-settings-reason" />
      </label>
      {err && <p className="text-sm text-bad" role="alert">{err}</p>}
      <button type="button" className="btn" disabled={!reason.trim() || m.isPending} onClick={save} data-testid="m365-gap-settings-save">{t('common.save')}</button>
    </section>
  );
}
