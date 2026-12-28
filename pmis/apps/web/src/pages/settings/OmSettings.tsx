import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry, type SettingsRegistryItem } from '@/api/settingsRegistry';

/**
 * REL-11: the O&M settings tab. Every om.* registry key renders here with
 * typed controls (boolean switch, number, number list) derived from its
 * registered validation.properties — never raw JSON. The readiness list
 * shows which prerequisite switch is off, and the Enable O&M wizard turns
 * a clean install into working O&M through the one settings write door.
 */
const WIZARD_KEYS = ['om.enabled', 'om.operations', 'om.handover', 'om.workspace', 'om.metrics'];

interface PropRule { type?: string; min?: number; max?: number; label_en?: string; label_ar?: string }

function propRules(item: SettingsRegistryItem): Record<string, PropRule> {
  const v = item.validation as unknown as { properties?: Record<string, PropRule> };
  return v.properties ?? {};
}

function currentObject(item: SettingsRegistryItem): Record<string, unknown> {
  const cur = item.current_value ?? item.default;
  return cur && typeof cur === 'object' && !Array.isArray(cur)
    ? (cur as Record<string, unknown>) : {};
}

function OmKeyEditor({ item, reason }: { item: SettingsRegistryItem; reason: string }) {
  const { t, i18n } = useTranslation();
  const save = useSaveSettingValue();
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const value = draft ?? currentObject(item);
  const rules = propRules(item);
  const label = (i18n.language.startsWith('ar') ? item.editor.label_ar : item.editor.label_en) ?? item.key;
  const set = (prop: string, v: unknown) => setDraft({ ...value, [prop]: v });
  return (
    <fieldset>
      <legend>{label} <span className="mono">{item.key}</span></legend>
      {Object.entries(rules).map(([prop, rule]) => {
        const propLabel = (i18n.language.startsWith('ar') ? rule.label_ar : rule.label_en) ?? prop;
        if (rule.type === 'boolean') {
          return (
            <label key={prop}>{propLabel}
              <input type="checkbox" checked={value[prop] === true}
                onChange={(e) => set(prop, e.target.checked)} />
            </label>
          );
        }
        if (rule.type === 'number') {
          return (
            <label key={prop}>{propLabel}
              <input inputMode="numeric" min={rule.min} max={rule.max}
                value={typeof value[prop] === 'number' ? String(value[prop]) : ''}
                onChange={(e) => set(prop, Number(e.target.value))} />
            </label>
          );
        }
        if (rule.type === 'array') {
          const arr = Array.isArray(value[prop]) ? (value[prop] as unknown[]) : [];
          return (
            <label key={prop}>{propLabel}
              <input value={arr.join(',')}
                onChange={(e) => set(prop, e.target.value.split(',')
                  .map((x) => Number(x.trim())).filter((x) => Number.isFinite(x)))} />
            </label>
          );
        }
        return null;
      })}
      <button type="button" disabled={!draft || save.isPending}
        onClick={() => draft && save.mutate(
          { key: item.key, scope: 'system', value: draft, reason, version: item.value_version },
          { onSuccess: () => setDraft(null) })}>
        {t('omset.save')}
      </button>
      {save.isError && <p role="alert">{t('omops.error')}</p>}
    </fieldset>
  );
}

export function OmSettings({ section }: { section: string }) {
  const { t } = useTranslation();
  const registry = useSettingsRegistry();
  const save = useSaveSettingValue();
  const [reason, setReason] = useState('O&M settings');
  const items = (registry.data?.items ?? []).filter((i) => i.key.startsWith('om.'));
  const inSection = items.filter((i) => i.editor.section === `om/${section}`);
  const wizard = async () => {
    // REL-11: the wizard also turns on the PTW and connector section keys,
    // so a clean install ends with permits and connectors working too.
    const extra = items
      .filter((i) => ['om/permits-ptw', 'om/connectors'].includes(i.editor.section ?? ''))
      .map((i) => i.key);
    for (const key of [...WIZARD_KEYS, ...extra]) {
      const item = items.find((i) => i.key === key);
      if (!item) continue;
      await save.mutateAsync({
        key, scope: 'system', reason,
        value: { ...currentObject(item), enabled: true },
        version: item.value_version,
      });
    }
  };
  return (
    <section aria-label={t('omset.title')}>
      <h2>{t('omset.title')}</h2>
      <label>{t('omset.reason')} <input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {section === 'master' && (
        <>
          <p>{t('omset.wizard_note')}</p>
          <button type="button" disabled={save.isPending} onClick={() => void wizard()}>
            {t('omset.wizard')}
          </button>
          <h3>{t('omset.readiness')}</h3>
          <ul>
            {[...WIZARD_KEYS, ...items
              .filter((i) => ['om/permits-ptw', 'om/connectors'].includes(i.editor.section ?? ''))
              .map((i) => i.key)].map((key) => {
              const item = items.find((i) => i.key === key);
              const on = item ? currentObject(item).enabled === true : false;
              return <li key={key}><span className="mono">{key}</span>: {on ? t('omset.on') : t('omset.off')}</li>;
            })}
          </ul>
        </>
      )}
      {inSection.length === 0
        ? <p>{t('omset.no_keys')}</p>
        : inSection.map((item) => <OmKeyEditor key={item.key} item={item} reason={reason} />)}
    </section>
  );
}
