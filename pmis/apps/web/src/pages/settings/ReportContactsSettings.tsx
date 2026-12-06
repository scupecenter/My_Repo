import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useReportContactsSetting, useSetReportContacts } from '@/api/reportContacts';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

interface Draft { enabled: boolean; reports: string[]; text_enabled: boolean; attachments_enabled: boolean; allowed_types: string[]; allow_upload: boolean; allow_executables: boolean; max_attachment_kb: number; figures_in_body: boolean }

const d0kb = (d: Draft | null, cur: number) => d?.max_attachment_kb ?? cur;
const d0 = (d: Draft | null, base: Draft) => d ?? base;

/**
 * Settings, Mail (migration 1873, contract 0.15.1873): reports to company contacts. A switch, off by default, and the list of reports that may be sent to a company's own contacts.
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
  const base: Draft = { enabled: cur.enabled, reports: cur.reports, text_enabled: cur.text_enabled, attachments_enabled: cur.attachments_enabled, allowed_types: cur.allowed_types, allow_upload: cur.allow_upload, allow_executables: cur.allow_executables, max_attachment_kb: cur.max_attachment_kb, figures_in_body: cur.figures_in_body };
  const noForm = d0(draft, base).enabled && !d0(draft, base).text_enabled && (!d0(draft, base).attachments_enabled || d0(draft, base).allowed_types.length === 0);
  const kbOk = Number.isInteger(d0kb(draft, cur.max_attachment_kb)) && d0kb(draft, cur.max_attachment_kb) >= 100 && d0kb(draft, cur.max_attachment_kb) <= 10240;
  const d = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const toggle = (code: string, on: boolean) => setDraft({ ...d, reports: on ? [...d.reports.filter((x) => x !== code), code] : d.reports.filter((x) => x !== code) });
  return (
    <section className="card space-y-3 p-4" data-testid="page-report-contacts">
      <h2 className="font-bold">{t('reportContacts.title')}</h2>
      <p className="text-sm text-mute">{t('reportContacts.note')}</p>
      <p className="mono text-xs text-mute" data-testid="report-contacts-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="report-contacts-enabled" checked={d.enabled} onChange={(e) => setDraft({ ...d, enabled: e.target.checked })} />{t('reportContacts.enabled')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="report-contacts-text" checked={d.text_enabled} onChange={(e) => setDraft({ ...d, text_enabled: e.target.checked })} />{t('reportContacts.text_enabled')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="report-contacts-attachments" checked={d.attachments_enabled} onChange={(e) => setDraft({ ...d, attachments_enabled: e.target.checked })} />{t('reportContacts.attachments_enabled')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="report-contacts-upload" checked={d.allow_upload} onChange={(e) => setDraft({ ...d, allow_upload: e.target.checked })} />{t('reportContacts.allow_upload')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="report-contacts-figures" checked={d.figures_in_body} onChange={(e) => setDraft({ ...d, figures_in_body: e.target.checked })} />{t('reportContacts.figures_in_body')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="report-contacts-executables" checked={d.allow_executables} onChange={(e) => setDraft({ ...d, allow_executables: e.target.checked, allowed_types: e.target.checked ? d.allowed_types : d.allowed_types.filter((x) => cur.file_types[x] !== 'executable') })} />{t('reportContacts.allow_executables')}</label>
      <fieldset className="space-y-1" data-testid="report-contacts-types"><legend className="text-sm font-semibold">{t('reportContacts.allowed_types')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {Object.keys(cur.file_types).map((ext) => {
            const exe = cur.file_types[ext] === 'executable';
            return <label key={ext} className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid={`report-contacts-type-${ext}`} disabled={exe && !d.allow_executables} checked={d.allowed_types.includes(ext)} onChange={(e) => setDraft({ ...d, allowed_types: e.target.checked ? [...d.allowed_types.filter((x) => x !== ext), ext] : d.allowed_types.filter((x) => x !== ext) })} /><span className="mono" dir="ltr">.{ext}</span></label>;
          })}
        </div>
      </fieldset>
      <label className="block text-sm">{t('reportContacts.max_kb')}
        <input type="number" min={100} max={10240} className="input ms-2 w-28" dir="ltr" data-testid="report-contacts-max-kb" value={d.max_attachment_kb} onChange={(e) => setDraft({ ...d, max_attachment_kb: Number(e.target.value) })} /></label>
      {noForm && <p role="alert" className="text-xs text-lateInk" data-testid="report-contacts-format-error">{t('reportContacts.format_required')}</p>}
      <ul className="grid gap-1" data-testid="report-contacts-reports">
        {cur.catalogue.map((c) => (
          <li key={c}><label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={`report-contacts-report-${c}`} checked={d.reports.includes(c)} onChange={(e) => toggle(c, e.target.checked)} />{t(`reportContacts.report_${c}`, { defaultValue: c })}</label></li>
        ))}
      </ul>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, reason, enabled: d.enabled, reports: d.reports, text_enabled: d.text_enabled, attachments_enabled: d.attachments_enabled, allowed_types: d.allowed_types, allow_upload: d.allow_upload, allow_executables: d.allow_executables, max_attachment_kb: d.max_attachment_kb, figures_in_body: d.figures_in_body }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <button className="btn btn-accent" data-testid="report-contacts-save" disabled={!dirty || !kbOk || noForm} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="report-contacts-dialog" title={t('reportContacts.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, enabled: d.enabled, reports: d.reports, text_enabled: d.text_enabled, attachments_enabled: d.attachments_enabled, allowed_types: d.allowed_types, allow_upload: d.allow_upload, allow_executables: d.allow_executables, max_attachment_kb: d.max_attachment_kb, figures_in_body: d.figures_in_body }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('reportContacts.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
