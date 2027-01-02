import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCompanyContactsSwitch, usePublicShareSwitch, useReportsSettings, useSetCompanyContactsSwitch, useSetPublicShareSwitch, useSetReportsSettings, type ReportsSettings as Cfg } from '@/api/reports';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Fmt = 'csv' | 'pdf' | 'email';
const FORMATS: Fmt[] = ['csv', 'pdf', 'email'];
interface Draft { logo: boolean; header_en: string; header_ar: string; formats: Record<string, Fmt[]>; row_limit: string; hidden: string[]; retention_days: string }
const from = (c: Cfg): Draft => ({ logo: c.logo, header_en: c.header_en, header_ar: c.header_ar, formats: c.formats as Record<string, Fmt[]>, row_limit: String(c.row_limit), hidden: c.hidden, retention_days: String(c.retention_days) });
const whole = (v: string, lo: number, hi: number) => /^[0-9]+$/.test(v.trim()) && Number(v) >= lo && Number(v) <= hi;

/**
 * The switch "send to company contacts" and its file options (contract 0.15.613, migration 8627; file options, migration 8630). OFF by default. While OFF nothing leaves the system
 * for a company contact; ON lets a report notice go to the saved contacts of a company, by hand or from a schedule: as text, and only when the owner allows it as the report PDF or an
 * uploaded file (a closed list of types, a size limit, no executables unless that is switched on). The switch is changed by a System Admin or an all-regions Settings delegate, a file option only by a System Admin with step-up; every change has a reason and is audited.
 */
interface CDraft { text_enabled: boolean; attachments_enabled: boolean; allow_upload: boolean; allow_executables: boolean; allowed_types: string[]; max_kb: string }
function CompanyContactsSwitch() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCompanyContactsSwitch(), set = useSetCompanyContactsSwitch();
  const [pending, setPending] = useState<{ enabled: boolean; d: CDraft } | null>(null);
  const [draft, setDraft] = useState<CDraft | null>(null);
  if (!q.data) return null;
  const cur = q.data;
  const d: CDraft = draft ?? { text_enabled: cur.text_enabled, attachments_enabled: cur.attachments_enabled, allow_upload: cur.allow_upload, allow_executables: cur.allow_executables, allowed_types: cur.allowed_types, max_kb: String(cur.max_attachment_kb) };
  const kbOk = whole(d.max_kb, 100, 10240);
  const upd = (x: Partial<CDraft>) => setDraft({ ...d, ...x });
  const types = Object.entries(cur.file_types).filter(([, g]) => cur.can_edit && (d.allow_executables || g !== 'executable'));
  const body = (p: { enabled: boolean; d: CDraft }, reason: string) => ({ enabled: p.enabled, reason, text_enabled: p.d.text_enabled, attachments_enabled: p.d.attachments_enabled, allow_upload: p.d.allow_upload, allow_executables: p.d.allow_executables, allowed_types: p.d.allowed_types, max_attachment_kb: Number(p.d.max_kb) });
  return (
    <fieldset className="space-y-2" data-testid="rs-contacts">
      <legend className="font-semibold">{t('reportSettings.contacts_title')}</legend>
      <p className="text-xs text-mute">{t('reportSettings.contacts_note')}</p>
      <p className="text-sm" data-testid="rs-contacts-state">{cur.enabled ? t('reportSettings.contacts_on') : t('reportSettings.contacts_off')}</p>
      {cur.can_edit && (
        <div className="space-y-1" data-testid="rs-contacts-options">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="rs-contacts-text" checked={d.text_enabled} onChange={(e) => upd({ text_enabled: e.target.checked })} />{t('reportSettings.contacts_text_enabled')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="rs-contacts-attachments" checked={d.attachments_enabled} onChange={(e) => upd({ attachments_enabled: e.target.checked })} />{t('reportSettings.contacts_attachments_enabled')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="rs-contacts-upload" checked={d.allow_upload} onChange={(e) => upd({ allow_upload: e.target.checked })} />{t('reportSettings.contacts_allow_upload')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="rs-contacts-exec" checked={d.allow_executables} onChange={(e) => upd({ allow_executables: e.target.checked, allowed_types: e.target.checked ? d.allowed_types : d.allowed_types.filter((x) => cur.file_types[x] !== 'executable') })} />{t('reportSettings.contacts_allow_executables')}</label>
          <fieldset className="flex flex-wrap gap-3 text-sm">
            <legend className="text-sm">{t('reportSettings.contacts_allowed_types')}</legend>
            {types.map(([ext]) => (
              <label key={ext} className="flex items-center gap-1"><input type="checkbox" data-testid={`rs-contacts-type-${ext}`} checked={d.allowed_types.includes(ext)} onChange={(e) => upd({ allowed_types: e.target.checked ? [...d.allowed_types, ext] : d.allowed_types.filter((x) => x !== ext) })} />{ext}</label>))}
          </fieldset>
          <label className="block text-sm">{t('reportSettings.contacts_max_kb')}
            <input className="input block w-32" inputMode="numeric" data-testid="rs-contacts-kb" value={d.max_kb} onChange={(e) => upd({ max_kb: e.target.value })} />
          </label>
          {!kbOk && <p className="text-sm text-danger" role="alert">{t('reportSettings.contacts_kb_range')}</p>}
          <div className="flex gap-2">
            <button type="button" className="btn" data-testid="rs-contacts-save" disabled={!kbOk || !d.text_enabled && !d.attachments_enabled} onClick={() => setPending({ enabled: cur.enabled, d })}>{t('reportSettings.contacts_save')}</button>
            <button type="button" className={`btn ${cur.enabled ? '' : 'btn-accent'}`} data-testid="rs-contacts-toggle" disabled={!kbOk} onClick={() => setPending({ enabled: !cur.enabled, d })}>
              {cur.enabled ? t('reportSettings.contacts_turn_off') : t('reportSettings.contacts_turn_on')}
            </button>
          </div>
        </div>
      )}
      {pending && (
        <FormDialog open onClose={() => setPending(null)} testid="rs-contacts-dialog" title={t('reportSettings.contacts_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, body: body(pending, reason) }, { onSuccess: () => { toast(t('settings.audited')); setPending(null); setDraft(null); } })}>
          <p className="text-sm text-mute">{pending.enabled ? t('reportSettings.contacts_confirm_on') : t('reportSettings.contacts_confirm_off')}</p>
        </FormDialog>
      )}
    </fieldset>
  );
}

/**
 * The switch "public report links" (contract 0.15.614, migration 8628). OFF by default. While OFF no link can be made and every link answers "not found". ON lets a person make
 * an expiring read-only link to the saved figures of a report; `days` is how long a new link lives (1 to 14). Only a System Admin (or an all-regions Settings delegate)
 * changes it, with a reason, and the change is audited.
 */
function PublicShareSwitch() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePublicShareSwitch(), set = useSetPublicShareSwitch();
  const [mode, setMode] = useState<'toggle' | 'days' | null>(null);
  const [days, setDays] = useState<string | null>(null);
  if (!q.data) return null;
  const cur = q.data;
  const d = days ?? String(cur.days);
  const okDays = whole(d, 1, 14);
  return (
    <fieldset className="space-y-2" data-testid="rs-share">
      <legend className="font-semibold">{t('reportSettings.share_title')}</legend>
      <p className="text-xs text-mute">{t('reportSettings.share_note')}</p>
      <p className="text-sm" data-testid="rs-share-state">{cur.enabled ? t('reportSettings.share_on', { days: cur.days }) : t('reportSettings.share_off')}</p>
      {cur.can_edit && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">{t('reportSettings.share_days')}
            <input className="input block w-24" inputMode="numeric" data-testid="rs-share-days" value={d} onChange={(e) => setDays(e.target.value)} aria-invalid={!okDays} />
          </label>
          <button type="button" className={`btn ${cur.enabled ? '' : 'btn-accent'}`} data-testid="rs-share-toggle" disabled={!okDays && !cur.enabled} onClick={() => setMode('toggle')}>
            {cur.enabled ? t('reportSettings.share_turn_off') : t('reportSettings.share_turn_on')}
          </button>
          {cur.enabled && Number(d) !== cur.days && okDays && <button type="button" className="btn" data-testid="rs-share-save" onClick={() => setMode('days')}>{t('reportSettings.share_save')}</button>}
        </div>
      )}
      {mode && (
        <FormDialog open onClose={() => setMode(null)} testid="rs-share-dialog" title={t('reportSettings.share_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: mode === 'days' ? true : !cur.enabled, days: mode === 'days' || !cur.enabled ? Number(d) : cur.days, reason }, { onSuccess: () => { toast(t('settings.audited')); setMode(null); setDays(null); } })}>
          <p className="text-sm text-mute">{mode === 'days' ? t('reportSettings.share_confirm_days', { days: d }) : cur.enabled ? t('reportSettings.share_confirm_off') : t('reportSettings.share_confirm_on', { days: d })}</p>
        </FormDialog>
      )}
    </fieldset>
  );
}

/**
 * Settings, Data, Reports (Report Center step 5, contract 0.15.603, migration 8624): the logo and header of a report, the formats each role may use (a role not
 * listed keeps all), the most rows in a run, the ready reports hidden from the library (hidden, never deleted) and how many days the delivery log shows. Everyone
 * signed in sees the values; a System Admin or an all-regions delegate of settings edit changes them with a reason (audited). The defaults are today's behaviour.
 */
export function ReportsSettingsScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useReportsSettings(), set = useSetReportsSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="rs-loading" />;
  const cur = q.data;
  const d = draft ?? from(cur);
  const ar = i18n.language === 'ar';
  const upd = (p: Partial<Draft>) => setDraft({ ...d, ...p });
  const valid = whole(d.row_limit, 100, 5000) && whole(d.retention_days, 30, 3650) && d.header_en.length <= 120 && d.header_ar.length <= 120;
  const body = { logo: d.logo, header_en: d.header_en.trim(), header_ar: d.header_ar.trim(), formats: d.formats, row_limit: Number(d.row_limit), hidden: d.hidden, retention_days: Number(d.retention_days) };
  const dirty = draft !== null && valid && JSON.stringify(body) !== JSON.stringify({ ...from(cur), row_limit: cur.row_limit, retention_days: cur.retention_days, header_en: cur.header_en, header_ar: cur.header_ar });
  const toggleFormat = (role: string, f: Fmt) => {
    const now = d.formats[role] ?? FORMATS;
    const next = now.includes(f) ? now.filter((x) => x !== f) : [...now, f];
    const formats = { ...d.formats };
    if (next.length === FORMATS.length) delete formats[role]; else formats[role] = FORMATS.filter((x) => next.includes(x));
    upd({ formats });
  };
  const when = cur.updated_at ? new Date(cur.updated_at).toLocaleString(ar ? 'ar-LY-u-nu-latn' : 'en-GB') : null;
  const off = !cur.can_edit;
  return (
    <section className="card space-y-4 p-4" data-testid="page-reports-settings">
      <h2 className="font-bold">{t('reportSettings.title')}</h2>
      <p className="text-sm text-mute">{t('reportSettings.note')}</p>
      <fieldset className="space-y-2" disabled={off}>
        <legend className="font-semibold">{t('reportSettings.header')}</legend>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="rs-logo" checked={d.logo} onChange={(e) => upd({ logo: e.target.checked })} />{t('reportSettings.logo')}</label>
        <label className="block text-sm">{t('reportSettings.header_en')}<input className="input block w-full" maxLength={120} data-testid="rs-header-en" value={d.header_en} onChange={(e) => upd({ header_en: e.target.value })} /></label>
        <label className="block text-sm">{t('reportSettings.header_ar')}<input className="input block w-full" dir="rtl" maxLength={120} data-testid="rs-header-ar" value={d.header_ar} onChange={(e) => upd({ header_ar: e.target.value })} /></label>
      </fieldset>
      <fieldset className="space-y-2" disabled={off}>
        <legend className="font-semibold">{t('reportSettings.formats')}</legend>
        <p className="text-xs text-mute">{t('reportSettings.formats_note')}</p>
        <table className="text-sm"><tbody>
          {cur.roles.map((r) => (
            <tr key={r.code} data-testid={`rs-role-${r.code}`}>
              <td className="pe-4 py-1">{(ar && r.name_ar) || r.name_en}</td>
              {FORMATS.map((f) => (
                <td key={f} className="pe-3"><label className="flex items-center gap-1"><input type="checkbox" data-testid={`rs-fmt-${r.code}-${f}`} checked={(d.formats[r.code] ?? FORMATS).includes(f)} onChange={() => toggleFormat(r.code, f)} />{t(`reportSettings.fmt_${f}`)}</label></td>
              ))}
            </tr>))}
        </tbody></table>
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={off}>
        <label className="block text-sm">{t('reportSettings.row_limit')}<input className="input block w-full" type="number" min={100} max={5000} dir="ltr" data-testid="rs-row-limit" aria-invalid={!whole(d.row_limit, 100, 5000)} value={d.row_limit} onChange={(e) => upd({ row_limit: e.target.value })} /></label>
        <label className="block text-sm">{t('reportSettings.retention')}<input className="input block w-full" type="number" min={30} max={3650} dir="ltr" data-testid="rs-retention" aria-invalid={!whole(d.retention_days, 30, 3650)} value={d.retention_days} onChange={(e) => upd({ retention_days: e.target.value })} /></label>
      </fieldset>
      <fieldset className="space-y-1" disabled={off}>
        <legend className="font-semibold">{t('reportSettings.hidden')}</legend>
        <p className="text-xs text-mute">{t('reportSettings.hidden_note')}</p>
        {cur.reports.map((r) => (
          <label key={r.key} className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={`rs-hide-${r.key}`} checked={d.hidden.includes(r.key)}
            onChange={(e) => upd({ hidden: e.target.checked ? [...d.hidden, r.key] : d.hidden.filter((k) => k !== r.key) })} />{ar ? r.title_ar : r.title_en}</label>))}
      </fieldset>
      <CompanyContactsSwitch />
      <PublicShareSwitch />
      {!valid && <p role="alert" className="text-sm text-lateInk" data-testid="rs-error">{t('reportSettings.range')}</p>}
      <p className="text-xs text-mute" data-testid="rs-updated">
        {cur.updated_by && when ? t('importsSettings.updated', { name: cur.updated_by.display_name, id: cur.updated_by.employee_id ?? '', when }) : t('importsSettings.never')}
      </p>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="rs-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="rs-readonly">{t('importsSettings.readonly')}</p>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, body: { ...body, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="rs-dialog" title={t('reportSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('reportSettings.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
