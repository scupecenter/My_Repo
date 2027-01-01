import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry } from '@/api/settingsRegistry';
import { errText } from '@/components/FormDialog';
import { fieldAria, fieldErrorId } from '@/lib/fields';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

const KEY = 'sites.interventions';
const DISCIPLINES = ['civil', 'power', 'rf', 'transmission', 'core', 'it', 'other'];
const SCENARIOS = ['new_build', 'expansion', 'hot_swap', 'cold_swap', 'relocation', 'upgrade'];

interface Cfg { enabled: boolean; max_open_per_discipline: number;
  allow_multiple_open_per_discipline: boolean; disciplines: string[]; scenarios: string[];
  [k: string]: unknown }

/** FEAT-02 Settings section: edits sites.interventions in settings_registry
 * through the one write door (PUT /settings/engine/value, admin + reason +
 * If-Match); the database validates the registered schema and audits. */
export function SiteInterventionsSettings() {
  const { t } = useTranslation();
  const reg = useSettingsRegistry();
  const save = useSaveSettingValue();
  const item = reg.data?.items.find((i) => i.key === KEY);
  const current = (item?.current_value ?? item?.default ?? null) as Cfg | null;
  const [edits, setDraft] = useState<Cfg | null>(null);
  const [reason, setReason] = useState('');
  const draft = edits ?? current;
  const maxOkNow = !!draft && Number.isInteger(draft.max_open_per_discipline)
    && draft.max_open_per_discipline >= 1 && draft.max_open_per_discipline <= 50;
  useUnsavedGuard({ scope: 'settings', dirty: edits !== null || reason !== '',
    label: t('feat02.settings_title'), needsReason: true,
    onSave: async (guardReason) => {
      if (!item || !draft || !maxOkNow || draft.disciplines.length === 0
        || draft.scenarios.length === 0) return false;
      await save.mutateAsync({ key: KEY, scope: 'global', value: draft,
        reason: guardReason, version: item.value_version });
      setDraft(null); setReason('');
      return true;
    } });
  if (reg.isError) return <p role="alert" className="text-sm">{errText(reg.error, t)}</p>;
  if (!item || !draft) return <p className="text-sm" data-testid="settings-feat02-loading">{t('feat02.settings_title')}</p>;
  const maxOk = maxOkNow;
  const valid = maxOk && draft.disciplines.length > 0 && draft.scenarios.length > 0
    && reason.trim().length >= 3;
  const toggle = (field: 'disciplines' | 'scenarios', v: string) => setDraft({
    ...draft, [field]: draft[field].includes(v)
      ? draft[field].filter((x) => x !== v) : [...draft[field], v] });
  return (
    <section className="space-y-3 rounded border border-line p-3" data-testid="settings-feat02">
      <h4 className="font-semibold">{t('feat02.settings_title')}</h4>
      <p className="text-sm text-mute">{t('feat02.settings_help')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="settings-feat02-enabled" checked={draft.enabled}
          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
        {t('feat02.settings_enabled')}</label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="settings-feat02-allow-multiple"
          checked={draft.allow_multiple_open_per_discipline}
          onChange={(e) => setDraft({ ...draft, allow_multiple_open_per_discipline: e.target.checked })} />
        {t('feat02.settings_allow_multiple')}</label>
      <label className="block text-sm">{t('feat02.settings_max')}
        <input type="number" min={1} max={50} step={1} className="input ms-2 w-24"
          {...fieldAria(maxOk ? {} : { '/max_open_per_discipline': 'invalid' }, '/max_open_per_discipline')}
          data-testid="settings-feat02-max" value={draft.max_open_per_discipline}
          onChange={(e) => setDraft({ ...draft, max_open_per_discipline: Number(e.target.value) })} /></label>
      {!maxOk && <p role="alert" id={fieldErrorId('/max_open_per_discipline')} className="text-sm">{t('feat02.settings_max_invalid')}</p>}
      <fieldset className="text-sm"><legend>{t('feat02.discipline')}</legend>
        <div className="flex flex-wrap gap-3">{DISCIPLINES.map((d) => (
          <label key={d} className="flex items-center gap-1">
            <input type="checkbox" checked={draft.disciplines.includes(d)}
              onChange={() => toggle('disciplines', d)} />{d}</label>))}</div></fieldset>
      <fieldset className="text-sm"><legend>{t('feat02.scenario')}</legend>
        <div className="flex flex-wrap gap-3">{SCENARIOS.map((s) => (
          <label key={s} className="flex items-center gap-1">
            <input type="checkbox" checked={draft.scenarios.includes(s)}
              onChange={() => toggle('scenarios', s)} />{s}</label>))}</div></fieldset>
      <div className="flex flex-wrap gap-2">
        <input aria-label={t('feat02.reason')} className="input" data-testid="settings-feat02-reason"
          value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('feat02.reason')} />
        <button type="button" className="btn" data-testid="settings-feat02-save"
          disabled={!valid || save.isPending}
          onClick={() => save.mutate({ key: KEY, scope: 'global', value: draft,
            reason: reason.trim(), version: item.value_version })}>{t('feat02.settings_save')}</button>
        <button type="button" className="btn" data-testid="settings-feat02-restore-defaults"
          disabled={save.isPending || !item.default}
          onClick={() => setDraft({ ...(item.default as Cfg) })}>{t('feat02.settings_restore_defaults')}</button>
      </div>
      {save.isError && <p role="alert" className="text-sm">{errText(save.error, t)}</p>}
      {save.isSuccess && <p className="text-sm" data-testid="settings-feat02-saved">{t('feat02.settings_saved')}</p>}
    </section>
  );
}
