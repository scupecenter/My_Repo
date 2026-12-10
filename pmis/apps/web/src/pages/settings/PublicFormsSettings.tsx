import { ClipboardList } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { useSites } from '@/api/sites';
import { useReviewPublicFormSubmission, usePublicForms, usePublicFormsSettings, usePublicFormSubmissions, useSavePublicForm, useSetPublicFormsSettings, type PublicFormAdmin, type PublicFormsSettings } from '@/api/publicForms';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = Pick<PublicFormsSettings, 'enabled' | 'honeypot' | 'per_form_per_hour' | 'per_ip_per_hour' | 'max_pending' | 'max_value_chars'>;
const FILLABLE = ['text', 'number', 'date', 'list', 'yes_no'];
const link = (token: string) => `${window.location.origin}/forms/${token}`;

/**
 * Settings > Registers > Public forms (I-5; migration 4243, contract 0.15.4243). OFF by default: while off, every public form link answers "no such form".
 * One screen: the switch and the limits (System Admin, reason, step-up, audited), the forms with their links, and the submissions waiting for review.
 */
export function PublicFormsSettings() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const q = usePublicFormsSettings();
  if (!q.data) return <QueryFallback queries={[q]} testid="pubforms-loading" />;
  const cur = q.data;
  return (
    <div className="space-y-4" data-testid="page-public-forms">
      <section className="card space-y-1 p-4">
        <h2 className="flex items-center gap-2 font-bold"><ClipboardList size={16} aria-hidden />{t('publicForms.title')}</h2>
        <p className="text-sm text-mute">{t('publicForms.note')}</p>
        <p className="text-xs text-mute" data-testid="pubforms-updated">
          {cur.updated_by && cur.updated_at ? t('publicForms.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, lang) }) : t('publicForms.never')}
        </p>
      </section>
      <ConfigCard cur={cur} />
      {cur.can_edit && <FormsCard enabled={cur.enabled} />}
      <ReviewCard />
    </div>
  );
}

function ConfigCard({ cur }: { cur: PublicFormsSettings }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetPublicFormsSettings();
  const base: Draft = { enabled: cur.enabled, honeypot: cur.honeypot, per_form_per_hour: cur.per_form_per_hour, per_ip_per_hour: cur.per_ip_per_hour, max_pending: cur.max_pending, max_value_chars: cur.max_value_chars };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const num = (key: keyof Draft, lo: number, hi: number) => (
    <label className="block text-sm"><span className="font-semibold">{t(`publicForms.${key}`)}</span>
      <input type="number" dir="ltr" min={lo} max={hi} className="input mt-1 w-40" data-testid={`pubforms-${key}`} disabled={ro} value={String(v[key])}
        onChange={(e) => patch({ [key]: Number(e.target.value) } as Partial<Draft>)} />
      <span className="block text-xs text-mute">{t('publicForms.range', { lo, hi })}</span></label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="pubforms-config">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="pubforms-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('publicForms.enabled')}</span><span className="block text-xs text-mute">{t('publicForms.enabled_note')}</span></span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="pubforms-honeypot" disabled={ro} checked={v.honeypot} onChange={(e) => patch({ honeypot: e.target.checked })} />
        <span><span className="font-semibold">{t('publicForms.honeypot')}</span><span className="block text-xs text-mute">{t('publicForms.honeypot_note')}</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {num('per_ip_per_hour', 1, 1000)}{num('per_form_per_hour', 1, 1000)}{num('max_pending', 1, 10000)}{num('max_value_chars', 20, 2000)}
      </div>
      {ro
        ? <p className="text-sm text-mute" data-testid="pubforms-readonly">{t('publicForms.readonly')}</p>
        : <button className="btn btn-accent" data-testid="pubforms-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('publicForms.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pubforms-dialog" title={t('publicForms.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="pubforms-confirm">{v.enabled ? t('publicForms.confirm_on') : t('publicForms.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

function FormsCard({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const forms = usePublicForms();
  const save = useSavePublicForm();
  const [edit, setEdit] = useState<PublicFormAdmin | 'new' | null>(null);
  const [created, setCreated] = useState<{ id: string; token: string } | null>(null);
  return (
    <section className="card space-y-3 p-4" data-testid="pubforms-forms">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold">{t('publicForms.forms')}</h3>
        <button className="btn" data-testid="pubforms-new" onClick={() => setEdit('new')}>{t('publicForms.new')}</button>
      </div>
      {!enabled && <p className="text-xs text-mute" data-testid="pubforms-off-note">{t('publicForms.off_note')}</p>}
      {created && (
        <div className="rounded-md bg-card2 p-3 text-sm" data-testid="pubforms-created">
          <p className="text-xs text-mute">{t('publicForms.link_once')}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="break-all text-xs" dir="ltr" data-testid={`pubforms-link-${created.id}`}>{link(created.token)}</code>
            <button className="btn" data-testid={`pubforms-copy-${created.id}`} onClick={() => { void navigator.clipboard?.writeText(link(created.token)); toast(t('publicForms.copied')); }}>{t('publicForms.copy')}</button>
          </div>
        </div>
      )}
      {forms.data && forms.data.length === 0 && <p className="text-sm text-mute" data-testid="pubforms-empty">{t('publicForms.none')}</p>}
      <ul className="space-y-2">
        {(forms.data ?? []).map((f) => (
          <li key={f.id} className="rounded-md bg-card2 p-3 text-sm" data-testid={`pubforms-row-${f.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{f.name}</span>
              <span className="text-xs text-mute">{f.register_key} · {t('publicForms.counts', { pending: f.pending, total: f.total })} · {f.enabled ? t('publicForms.open') : t('publicForms.closed')}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <button className="btn" data-testid={`pubforms-edit-${f.id}`} onClick={() => setEdit(f)}>{t('common.edit')}</button>
            </div>
          </li>
        ))}
      </ul>
      {edit && <FormEditor key={typeof edit === 'string' ? 'new' : edit.id} form={edit === 'new' ? null : edit} busy={save.isPending} error={save.isError ? errText(save.error, t) : null} onClose={() => setEdit(null)}
        onSave={(id, body) => save.mutate({ id, body }, { onSuccess: (saved) => { toast(t('settings.audited')); setEdit(null); if (saved.token) setCreated({ id: saved.id, token: saved.token }); } })} />}
    </section>
  );
}

function FormEditor({ form, busy, error, onClose, onSave }: { form: PublicFormAdmin | null; busy: boolean; error: string | null; onClose: () => void; onSave: (id: string | undefined, body: import('@/api/publicForms').PublicFormInput) => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const defs = useRegisterDefs();
  const sites = useSites({ q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' });
  const [reg, setReg] = useState(form?.register_key ?? '');
  const [name, setName] = useState(form?.name ?? '');
  const [site, setSite] = useState(form?.site_id ?? '');
  const [fields, setFields] = useState<string[]>(form?.fields ?? []);
  const [req, setReq] = useState<string[]>(form?.required ?? []);
  const [open, setOpen] = useState(form?.enabled ?? true);
  const [max, setMax] = useState(form?.max_submissions ? String(form.max_submissions) : '');
  const [exp, setExp] = useState(form?.expires_at ? form.expires_at.slice(0, 10) : '');
  const list = defs.data?.find((d) => d.register_key === reg)?.fields.filter((f) => FILLABLE.includes(f.type) && !f.read_only) ?? [];
  const items = sites.data?.pages.flatMap((p) => p.items) ?? [];
  const toggle = (arr: string[], set: (a: string[]) => void, code: string) => set(arr.includes(code) ? arr.filter((c) => c !== code) : [...arr, code]);
  const ok = name.trim() !== '' && !!site && fields.length > 0 && (form !== null || reg !== '');
  return (
    <FormDialog open onClose={onClose} testid="pubforms-editor" title={form ? t('publicForms.edit') : t('publicForms.new')} busy={busy} error={error} disabled={!ok}
      onSubmit={(reason) => onSave(form?.id, {
        ...(form ? {} : { register_key: reg }), name: name.trim(), fields, required: req.filter((c) => fields.includes(c)), site_id: site, enabled: open,
        expires_at: exp ? new Date(`${exp}T23:59:59Z`).toISOString() : null, max_submissions: max ? Number(max) : null, reason })}>
      <div className="space-y-3 text-sm">
        {!form && (
          <label className="block"><span className="font-semibold">{t('publicForms.register')}</span>
            <select className="input mt-1" data-testid="pubforms-register" value={reg} onChange={(e) => { setReg(e.target.value); setFields([]); setReq([]); }}>
              <option value="" />
              {(defs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{(ar && d.name_ar) || d.name_en}</option>)}
            </select></label>
        )}
        <label className="block"><span className="font-semibold">{t('publicForms.name')}</span>
          <input className="input mt-1" data-testid="pubforms-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="block"><span className="font-semibold">{t('publicForms.site')}</span>
          <select className="input mt-1" data-testid="pubforms-site" value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="" />
            {items.map((s) => <option key={s.id} value={s.id}>{s.site_code} {s.name}</option>)}
          </select>
          <span className="block text-xs text-mute">{t('publicForms.site_note')}</span></label>
        <fieldset><legend className="font-semibold">{t('publicForms.fields')}</legend>
          {list.length === 0 && <p className="text-xs text-mute">{t('publicForms.pick_register')}</p>}
          <ul className="mt-1 grid gap-1 sm:grid-cols-2">
            {list.map((f) => (
              <li key={f.code} className="flex items-center gap-2">
                <input type="checkbox" data-testid={`pubforms-field-${f.code}`} checked={fields.includes(f.code)} onChange={() => toggle(fields, setFields, f.code)} />
                <span>{(ar && f.label_ar) || f.label_en}</span>
                <label className="ms-auto flex items-center gap-1 text-xs text-mute"><input type="checkbox" data-testid={`pubforms-req-${f.code}`} disabled={!fields.includes(f.code)} checked={req.includes(f.code)} onChange={() => toggle(req, setReq, f.code)} />{t('publicForms.required_short')}</label>
              </li>
            ))}
          </ul></fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="font-semibold">{t('publicForms.max_submissions')}</span>
            <input type="number" min={1} max={100000} dir="ltr" className="input mt-1" data-testid="pubforms-max" value={max} onChange={(e) => setMax(e.target.value)} /></label>
          <label className="block"><span className="font-semibold">{t('publicForms.expires')}</span>
            <input type="date" dir="ltr" className="input mt-1" data-testid="pubforms-expires" value={exp} onChange={(e) => setExp(e.target.value)} /></label>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="pubforms-open" checked={open} onChange={(e) => setOpen(e.target.checked)} />{t('publicForms.open')}</label>
      </div>
    </FormDialog>
  );
}

function ReviewCard() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const subs = usePublicFormSubmissions(status);
  const review = useReviewPublicFormSubmission();
  const [pick, setPick] = useState<{ id: string; action: 'accept' | 'reject' } | null>(null);
  return (
    <section className="card space-y-3 p-4" data-testid="pubforms-review">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold">{t('publicForms.submissions')}</h3>
        <select className="input w-40" data-testid="pubforms-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {['pending', 'accepted', 'rejected'].map((s) => <option key={s} value={s}>{t(`publicForms.status_${s}`)}</option>)}
        </select>
      </div>
      {subs.data && subs.data.length === 0 && <p className="text-sm text-mute" data-testid="pubforms-no-subs">{t('publicForms.no_subs')}</p>}
      <ul className="space-y-2">
        {(subs.data ?? []).map((s) => (
          <li key={s.id} className="rounded-md bg-card2 p-3 text-sm" data-testid={`pubforms-sub-${s.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{s.form_name}</span><span className="text-xs text-mute">{fmtDateTime(s.created_at, lang)}</span></div>
            <dl className="mt-1 grid gap-x-3 sm:grid-cols-2">
              {Object.entries(s.data).map(([k, val]) => <div key={k} className="flex justify-between gap-2"><dt className="text-mute">{k}</dt><dd dir="auto">{String(val)}</dd></div>)}
            </dl>
            {s.status === 'pending' && (
              <div className="mt-2 flex gap-2">
                <button className="btn btn-accent" data-testid={`pubforms-accept-${s.id}`} onClick={() => setPick({ id: s.id, action: 'accept' })}>{t('publicForms.accept')}</button>
                <button className="btn" data-testid={`pubforms-reject-${s.id}`} onClick={() => setPick({ id: s.id, action: 'reject' })}>{t('publicForms.reject')}</button>
              </div>
            )}
            {s.note && <p className="mt-1 text-xs text-mute">{s.note}</p>}
          </li>
        ))}
      </ul>
      {pick && (
        <FormDialog open onClose={() => setPick(null)} testid="pubforms-review-dialog" title={t(`publicForms.${pick.action}`)} busy={review.isPending} error={review.isError ? errText(review.error, t) : null}
          onSubmit={(reason) => review.mutate({ ...pick, reason }, { onSuccess: () => { toast(t('settings.audited')); setPick(null); } })}>
          <p className="text-sm text-mute">{t(pick.action === 'accept' ? 'publicForms.accept_note' : 'publicForms.reject_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
