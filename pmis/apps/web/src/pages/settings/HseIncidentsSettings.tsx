import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useHseSettings, useSetHseSettings, type HseSettings } from '@/api/hseIncidents';
import { useListCatalogue } from '@/api/lists';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings, Registers, HSE incidents (contract 0.15.2300, N-125): the switch of the HSE incident module (off by default) and its rules. Off leaves the Incidents &
 * Security register exactly as it was; on adds corrective actions as tasks, exposure hours, the incident rates and the dashboard figures. Own save, reason and audit row.
 */
export function HseIncidentsSettings() {
  const q = useHseSettings();
  if (!q.data) return <section className="card p-4" data-testid="hse-settings"><QueryFallback queries={[q]} testid="hse-settings-loading" /></section>;
  return <Form key={q.data.version} s={q.data} />;
}

function Pick({ title, codes, value, onChange, testid }: { title: string; codes: { code: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; testid: string }) {
  return (
    <fieldset className="space-y-1" data-testid={testid}>
      <legend className="text-sm font-semibold">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {codes.map((c) => (
          <label key={c.code} className="chip inline-flex min-h-[44px] items-center gap-2 px-3">
            <input type="checkbox" checked={value.includes(c.code)} onChange={(e) => onChange(e.target.checked ? [...value, c.code] : value.filter((x) => x !== c.code))} />
            {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Form({ s }: { s: HseSettings }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const save = useSetHseSettings();
  const types = useListCatalogue('IncidentType');
  const sevs = useListCatalogue('IncidentSeverity');
  const [enabled, setEnabled] = useState(s.enabled);
  const [base, setBase] = useState(String(s.rate_base_hours));
  const [rt, setRt] = useState(s.recordable_types);
  const [rs, setRs] = useState(s.recordable_severities);
  const [lt, setLt] = useState(s.lost_time_types);
  const [warn, setWarn] = useState(String(s.overdue_notice.warn_days));
  const [rep, setRep] = useState(String(s.overdue_notice.repeat_days));
  const [open, setOpen] = useState(false);
  const ar = i18n.language.startsWith('ar');
  const opts = (c: typeof types.data) => (c?.values ?? []).filter((v) => v.is_active).map((v) => ({ code: v.code, label: ar ? (v.label_ar ?? v.label_en) : v.label_en }));
  const baseOk = /^\d{1,9}$/.test(base) && Number(base) >= 1;
  const warnOk = /^\d{1,2}$/.test(warn) && Number(warn) <= 60;
  const repOk = /^\d{1,2}$/.test(rep) && Number(rep) >= 1 && Number(rep) <= 60;
  const body = { enabled, rate_base_hours: Number(base), recordable_types: rt, recordable_severities: rs, lost_time_types: lt, overdue_notice: { warn_days: Number(warn), repeat_days: Number(rep) } };
  const dirty = JSON.stringify(body) !== JSON.stringify({ enabled: s.enabled, rate_base_hours: s.rate_base_hours, recordable_types: s.recordable_types, recordable_severities: s.recordable_severities, lost_time_types: s.lost_time_types, overdue_notice: s.overdue_notice });
  return (
    <section className="card space-y-4 p-4" data-testid="hse-settings">
      <h2 className="font-bold">{t('hse.settings_title')}</h2>
      <p className="text-sm text-mute">{t('hse.settings_note')}</p>
      <label className="inline-flex min-h-[44px] items-center gap-3 text-sm font-semibold">
        <input type="checkbox" role="switch" data-testid="hse-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {t('hse.enabled')}
      </label>
      {s.enabled && <Link to="/hse/incidents" className="btn min-h-[44px]" data-testid="hse-open">{t('hse.title')}</Link>}
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('hse.base_hours')}<input inputMode="numeric" className="input mt-1 block w-36" data-testid="hse-base" value={base} onChange={(e) => setBase(e.target.value)} aria-invalid={!baseOk} /></label>
        <label className="text-sm">{t('hse.warn_days')}<input inputMode="numeric" className="input mt-1 block w-24" data-testid="hse-warn" value={warn} onChange={(e) => setWarn(e.target.value)} aria-invalid={!warnOk} /></label>
        <label className="text-sm">{t('hse.repeat_days')}<input inputMode="numeric" className="input mt-1 block w-24" data-testid="hse-repeat" value={rep} onChange={(e) => setRep(e.target.value)} aria-invalid={!repOk} /></label>
      </div>
      <Pick title={t('hse.recordable_types')} codes={opts(types.data)} value={rt} onChange={setRt} testid="hse-rt" />
      <Pick title={t('hse.recordable_severities')} codes={opts(sevs.data)} value={rs} onChange={setRs} testid="hse-rs" />
      <Pick title={t('hse.lost_time_types')} codes={opts(types.data)} value={lt} onChange={setLt} testid="hse-lt" />
      <button type="button" className="btn btn-accent min-h-[44px]" data-testid="hse-save" disabled={!dirty || !baseOk || !warnOk || !repOk} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="hse-dialog" title={t('hse.settings_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
