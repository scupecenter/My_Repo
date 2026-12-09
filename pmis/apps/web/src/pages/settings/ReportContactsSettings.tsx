import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useReportContactsSetting, useSetReportContacts } from '@/api/reportContacts';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

interface Draft { enabled: boolean; reports: string[] }

/**
 * Settings, Mail (migration 1113, contract 0.15.1113): reports to company contacts. A switch, off by default, and the list of reports that may be sent to a company's own contacts.
 * System Admin only; saving needs a reason and step-up. The mail policy stays the second lock: this kind of mail always goes to outside addresses.
 */
export function ReportContactsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useReportContactsSetting(), set = useSetReportContacts();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="report-contacts-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, reports: cur.reports };
  const d = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const toggle = (code: string, on: boolean) => setDraft({ ...d, reports: on ? [...d.reports.filter((x) => x !== code), code] : d.reports.filter((x) => x !== code) });
  return (
    <section className="card space-y-3 p-4" data-testid="page-report-contacts">
      <h2 className="font-bold">{t('reportContacts.title')}</h2>
      <p className="text-sm text-mute">{t('reportContacts.note')}</p>
      <p className="mono text-xs text-mute" data-testid="report-contacts-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="report-contacts-enabled" checked={d.enabled} onChange={(e) => setDraft({ ...d, enabled: e.target.checked })} />{t('reportContacts.enabled')}</label>
      <ul className="grid gap-1" data-testid="report-contacts-reports">
        {cur.catalogue.map((c) => (
          <li key={c}><label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={`report-contacts-report-${c}`} checked={d.reports.includes(c)} onChange={(e) => toggle(c, e.target.checked)} />{t(`reportContacts.report_${c}`, { defaultValue: c })}</label></li>
        ))}
      </ul>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, reason, enabled: d.enabled, reports: d.reports }, { onSuccess: () => { toast(t('settings.audited')); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <button className="btn btn-accent" data-testid="report-contacts-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="report-contacts-dialog" title={t('reportContacts.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, enabled: d.enabled, reports: d.reports }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('reportContacts.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
