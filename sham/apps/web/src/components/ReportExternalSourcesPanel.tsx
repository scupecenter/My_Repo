import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDeleteReportExternalSource, useReadReportExternalSource, useReportExternalSources,
  useSaveReportExternalSource, useTestReportExternalSource, useVisibleReportExternalSources,
  type ReportExternalRead, type ReportExternalSource,
} from '@/api/reportExternalSources';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

const blank = {
  id: null as string | null, code: '', name_en: '', name_ar: '',
  project_id: '', region_id: '', endpoint_url: '', auth_header: 'Authorization',
  secret: '', clear_secret: false, enabled: false, refresh_minutes: 60, reason: '',
};

/**
 * DIRECT-ACT-47 (migration 10102): external data sources on the Report
 * Center. Enabled sources inside the caller's scope show as live-read
 * cards; a System Admin additionally gets the full settings form
 * (scope, https link, sealed secret entered once and never shown back,
 * test, activate/deactivate, delete). Activation is data entry only.
 */
export function ReportExternalSourcesPanel() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const visible = useVisibleReportExternalSources();
  const admin = useReportExternalSources();
  const save = useSaveReportExternalSource();
  const test = useTestReportExternalSource();
  const remove = useDeleteReportExternalSource();
  const read = useReadReportExternalSource();
  const [form, setForm] = useState(blank);
  // the form as it was loaded (blank, an edited source, or just saved): anything typed past it is an unsaved draft the guard asks about
  const [baseline, setBaseline] = useState(blank);
  const [reads, setReads] = useState<Record<string, ReportExternalRead>>({});
  const set = (k: keyof typeof blank, v: string | boolean | number | null) =>
    setForm((f) => ({ ...f, [k]: v }));
  const edit = (s: ReportExternalSource) => {
    const next = {
      id: s.id, code: s.code, name_en: s.name_en, name_ar: s.name_ar,
      project_id: s.project_id ?? '', region_id: s.region_id == null ? '' : String(s.region_id),
      endpoint_url: s.endpoint_url, auth_header: s.auth_header,
      secret: '', clear_secret: false, enabled: s.enabled,
      refresh_minutes: s.refresh_minutes, reason: '',
    };
    setForm(next);
    setBaseline(next);
  };
  const doSave = () => save.mutate({
    id: form.id, code: form.code, name_en: form.name_en, name_ar: form.name_ar,
    project_id: form.project_id || null,
    region_id: form.region_id === '' ? null : Number(form.region_id),
    endpoint_url: form.endpoint_url, auth_header: form.auth_header,
    ...(form.secret ? { secret: form.secret } : {}),
    clear_secret: form.clear_secret, enabled: form.enabled,
    refresh_minutes: form.refresh_minutes, reason: form.reason,
  }, { onSuccess: () => { setForm(blank); setBaseline(blank); } });
  // Decision 11: leaving with a typed source draft (link, sealed secret, reason…) asks first; Save from the dialog needs the reason the form requires
  useUnsavedGuard({
    scope: 'inline',
    dirty: JSON.stringify(form) !== JSON.stringify(baseline),
    label: t('reportExternal.title'),
    onSave: () => { if (!form.reason) return false; doSave(); return 'stay'; },
  });
  const doRead = (id: string) =>
    read.mutate(id, { onSuccess: (r) => setReads((m) => ({ ...m, [id]: r })) });
  const sources = visible.data?.sources ?? [];
  if (!sources.length && admin.isError) return null;
  return (
    <section className="card space-y-3 p-4 print:hidden" data-testid="rc-external-sources">
      <h2 className="text-base font-bold">{t('reportExternal.title')}</h2>
      <p className="text-sm text-mute">{t('reportExternal.note')}</p>
      {!!sources.length && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {sources.map((s) => (
            <div key={s.id} className="card space-y-1 p-3 text-sm" data-testid={`rc-external-${s.code}`}>
              <p className="font-semibold">{ar && s.name_ar ? s.name_ar : s.name_en}</p>
              <p className="text-mute">{t('reportExternal.refresh', { minutes: s.refresh_minutes })}
                {s.last_read_at ? ` · ${t('reportExternal.last_read', { when: new Date(s.last_read_at).toLocaleString(ar ? 'ar' : 'en-GB'), status: s.last_read_status ?? '' })}` : ''}</p>
              <button type="button" className="btn" disabled={read.isPending}
                onClick={() => doRead(s.id)} data-testid={`rc-external-read-${s.code}`}>
                {t('reportExternal.read_now')}
              </button>
              {reads[s.id] && (
                <div data-testid={`rc-external-result-${s.code}`}>
                  <p className={reads[s.id]!.status === 'ok' ? '' : 'text-lateInk'} role={reads[s.id]!.status === 'ok' ? undefined : 'alert'}>
                    {reads[s.id]!.status} · {reads[s.id]!.detail} · {new Date(reads[s.id]!.as_of).toLocaleString(ar ? 'ar' : 'en-GB')}
                  </p>
                  {reads[s.id]!.data != null && (
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs">
                      {typeof reads[s.id]!.data === 'string' ? String(reads[s.id]!.data) : JSON.stringify(reads[s.id]!.data, null, 1)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {admin.data && (
        <div className="space-y-2" data-testid="rc-external-admin">
          <h3 className="text-sm font-semibold">{t('reportExternal.settings')}</h3>
          <ul className="space-y-1 text-sm">
            {admin.data.sources.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2" data-testid={`rc-external-row-${s.code}`}>
                <span className="font-semibold">{s.code}</span>
                <span className="text-mute">{s.enabled ? t('reportExternal.enabled') : t('reportExternal.disabled')}
                  {' · '}{s.has_secret ? t('reportExternal.secret_set') : t('reportExternal.secret_none')}
                  {s.last_test_status ? ` · ${t('reportExternal.last_test', { status: s.last_test_status })}` : ''}</span>
                <button type="button" className="btn" onClick={() => edit(s)}>{t('reportExternal.edit')}</button>
                <button type="button" className="btn" disabled={!form.reason || test.isPending}
                  onClick={() => test.mutate({ id: s.id, reason: form.reason })}>{t('reportExternal.test')}</button>
                <button type="button" className="btn" disabled={!form.reason || remove.isPending}
                  onClick={() => remove.mutate({ id: s.id, reason: form.reason })}>{t('reportExternal.delete')}</button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <label>{t('reportExternal.code')}<input className="input block" value={form.code} onChange={(e) => set('code', e.target.value)} data-testid="rc-external-code" /></label>
            <label>{t('reportExternal.name_en')}<input className="input block" value={form.name_en} onChange={(e) => set('name_en', e.target.value)} /></label>
            <label>{t('reportExternal.name_ar')}<input className="input block" value={form.name_ar} onChange={(e) => set('name_ar', e.target.value)} /></label>
            <label>{t('reportExternal.project_id')}<input className="input block" value={form.project_id} onChange={(e) => set('project_id', e.target.value)} /></label>
            <label>{t('reportExternal.region_id')}<input className="input block" type="number" value={form.region_id} onChange={(e) => set('region_id', e.target.value)} /></label>
            <label>{t('reportExternal.endpoint')}<input className="input block" type="url" value={form.endpoint_url} onChange={(e) => set('endpoint_url', e.target.value)} data-testid="rc-external-endpoint" /></label>
            <label>{t('reportExternal.auth_header')}<input className="input block" value={form.auth_header} onChange={(e) => set('auth_header', e.target.value)} /></label>
            <label>{t('reportExternal.secret')}<input className="input block" type="password" autoComplete="new-password" value={form.secret} onChange={(e) => set('secret', e.target.value)} data-testid="rc-external-secret" /></label>
            <label>{t('reportExternal.refresh_minutes')}<input className="input block" type="number" min={1} max={1440} value={form.refresh_minutes} onChange={(e) => set('refresh_minutes', Number(e.target.value))} /></label>
            <label>{t('reportExternal.reason')}<input className="input block" value={form.reason} onChange={(e) => set('reason', e.target.value)} data-testid="rc-external-reason" /></label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} data-testid="rc-external-enabled" />
              {t('reportExternal.enabled')}
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={form.clear_secret} onChange={(e) => set('clear_secret', e.target.checked)} />
              {t('reportExternal.clear_secret')}
            </label>
            <button type="button" className="btn btn-primary" disabled={save.isPending || !form.reason} onClick={doSave} data-testid="rc-external-save">
              {t('reportExternal.save')}
            </button>
            <button type="button" className="btn" onClick={() => { setForm(blank); setBaseline(blank); }}>{t('reportExternal.new')}</button>
          </div>
          {(save.isError || test.isError || remove.isError) && (
            <p className="text-lateInk" role="alert">{t('reportExternal.failed')}</p>
          )}
          {test.data && <p data-testid="rc-external-test-result">{test.data.test_status} · {test.data.test_detail}</p>}
        </div>
      )}
    </section>
  );
}
