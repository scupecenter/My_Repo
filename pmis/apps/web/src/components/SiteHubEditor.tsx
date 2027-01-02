import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { useSiteMasterSections } from '@/api/siteMaster';
import { SITE_HUB_NAMES, isSiteHubBuiltin, siteHubListKind, siteHubName, siteHubSubmenus, type SiteHubName } from '@/lib/siteMasterMenus';
import { Select } from '@/components/ui/Select';

type Hub = { pinned?: number; scopes?: string[]; default_scopes?: string[]; hidden_cols?: number[]; names?: SiteHubName[] };

/**
 * Settings > Registers > Site Hub: the ONE definition place of the Site Hub lists (standard built-in lists and
 * admin-added additional lists). Each list row carries its names (English and Arabic) and its identifiers: the
 * register and fields picked from the one register catalogue, the PLC stage code (#3916) and the WBS package
 * code (#3873). Rename any row, delete a list row, add an additional row, or reset to the defaults — the Hub
 * row itself cannot be deleted. Also: pinned columns (0 to 6), scope order, default scopes (none ticked =
 * every column) and Master columns the Hub never shows. Screens > Interface and Workflow > Columns only link
 * here; a personal scope preference never edits this definition.
 */
export function SiteHubEditor({ value, onChange, disabled }: { value: Hub; onChange: (next: Hub) => void; disabled?: boolean }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const sections = useSiteMasterSections();
  const registers = useRegisterDefs();
  const keys = siteHubSubmenus(value.names).map((m) => m.key);
  const first = (value.scopes ?? []).filter((k) => keys.includes(k));
  const order = [...first, ...keys.filter((k) => !first.includes(k))];
  const dflt = value.default_scopes ?? [];
  const hidden = value.hidden_cols ?? [];
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const n = [...order];
    [n[i], n[j]] = [n[j]!, n[i]!];
    onChange({ ...value, scopes: n });
  };
  const master = sections.data?.items.find((m) => m.key === 'master');
  const names: SiteHubName[] = value.names?.length ? value.names : SITE_HUB_NAMES;
  const setName = (k: string, lang: 'en' | 'ar', v: string) => onChange({ ...value, names: names.map((n) => (n.key === k ? { ...n, [lang]: v } : n)) });
  const setId = (k: string, patch: Partial<SiteHubName>) => onChange({
    ...value,
    names: names.map((n) => {
      if (n.key !== k) return n;
      const next: SiteHubName = { ...n, ...patch };
      // an empty identifier is absent, never a blank binding; fields belong to the chosen register only
      if (!next.register_key) { delete next.register_key; delete next.field_codes; }
      if (!next.field_codes?.length) delete next.field_codes;
      if (!next.stage_code?.trim()) delete next.stage_code;
      if (!next.package_code?.trim()) delete next.package_code;
      return next;
    }),
  });
  const deleteName = (k: string) => onChange({ ...value, names: names.filter((n) => n.key !== k), scopes: order.filter((x) => x !== k), default_scopes: dflt.filter((x) => x !== k) });
  const addName = () => {
    let n = 1;
    while (names.some((x) => x.key === `custom_${n}`)) n += 1;
    onChange({ ...value, names: [...names, { key: `custom_${n}`, en: `Custom ${n}`, ar: `مخصص ${n}` }] });
  };
  return (
    <fieldset className="space-y-2 border-0 p-0" disabled={disabled} data-testid="ui-site-hub">
      <legend className="text-sm font-semibold">{t('ui.site_hub')}</legend>
      <p className="text-xs text-mute">{t('ui.site_hub_hint')}</p>
      <label className="block text-sm">{t('ui.site_hub_pinned')}
        <input type="number" min={0} max={6} className="input ms-2 w-20 font-normal" data-testid="ui-site-hub-pinned" value={value.pinned ?? 2}
          onChange={(e) => onChange({ ...value, pinned: Math.max(0, Math.min(6, Math.trunc(Number(e.target.value) || 0))) })} />
      </label>
      <div className="space-y-1" data-testid="ui-site-hub-names">
        <p className="text-sm font-semibold">{t('ui.site_hub_names')}</p>
        {names.map((n) => {
          const d = SITE_HUB_NAMES.find((x) => x.key === n.key);
          const reg = (registers.data ?? []).find((r) => r.register_key === n.register_key);
          return (
            <div key={n.key} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`ui-site-hub-name-${n.key}`}>
              <span className="w-44 shrink-0">{(ar ? d?.ar : d?.en) ?? (isSiteHubBuiltin(n.key) ? n.key : ar ? n.ar : n.en)}
                {n.key !== 'hub' && <span className="chip ms-1" data-testid={`ui-site-hub-kind-${n.key}`}>{t(`ui.site_hub_kind_${siteHubListKind(n.key)}`)}</span>}
              </span>
              <label className="flex items-center gap-1 text-xs">{t('ui.site_hub_name_en')}
                <input className="input w-44 font-normal" maxLength={60} required data-testid={`ui-site-hub-name-${n.key}-en`} value={n.en} onChange={(e) => setName(n.key, 'en', e.target.value)} />
              </label>
              <label className="flex items-center gap-1 text-xs">{t('ui.site_hub_name_ar')}
                <input className="input w-44 font-normal" maxLength={60} required dir="rtl" data-testid={`ui-site-hub-name-${n.key}-ar`} value={n.ar} onChange={(e) => setName(n.key, 'ar', e.target.value)} />
              </label>
              {n.key !== 'hub' && (
                <button type="button" className="btn px-1.5 py-1 text-xs" data-testid={`ui-site-hub-name-${n.key}-delete`} onClick={() => deleteName(n.key)}>{t('ui.site_hub_name_delete')}</button>
              )}
              {n.key !== 'hub' && (
                <span className="flex flex-wrap items-center gap-2" data-testid={`ui-site-hub-ids-${n.key}`}>
                  <label className="flex items-center gap-1 text-xs">{t('ui.site_hub_register')}
                    <Select className="input w-44 font-normal" data-testid={`ui-site-hub-register-${n.key}`} value={n.register_key ?? ''}
                      onChange={(e) => setId(n.key, { register_key: e.target.value || undefined, field_codes: undefined })}>
                      <option value="">{t('ui.site_hub_register_none')}</option>
                      {(registers.data ?? []).map((r) => <option key={r.register_key} value={r.register_key}>{(ar && r.name_ar) || r.name_en}</option>)}
                    </Select>
                  </label>
                  {reg && (
                    <details className="rounded border border-line px-2 py-1 text-xs">
                      <summary className="cursor-pointer">{t('ui.site_hub_fields', { n: n.field_codes?.length ?? 0 })}</summary>
                      <span className="mt-1 flex max-h-40 flex-wrap gap-x-3 gap-y-1 overflow-auto">
                        {reg.fields.map((f) => (
                          <label key={f.code} className="flex items-center gap-1">
                            <input type="checkbox" data-testid={`ui-site-hub-field-${n.key}-${f.code}`} checked={(n.field_codes ?? []).includes(f.code)}
                              onChange={(e) => setId(n.key, { field_codes: e.target.checked ? [...(n.field_codes ?? []), f.code] : (n.field_codes ?? []).filter((x) => x !== f.code) })} />
                            {(ar && f.label_ar) || f.label_en}
                          </label>
                        ))}
                      </span>
                    </details>
                  )}
                  <label className="flex items-center gap-1 text-xs">{t('ui.site_hub_stage')}
                    <input className="input w-32 font-normal" maxLength={61} pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,60}" data-testid={`ui-site-hub-stage-${n.key}`} value={n.stage_code ?? ''}
                      onChange={(e) => setId(n.key, { stage_code: e.target.value })} />
                  </label>
                  <label className="flex items-center gap-1 text-xs">{t('ui.site_hub_package')}
                    <input className="input w-32 font-normal" maxLength={61} pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,60}" data-testid={`ui-site-hub-package-${n.key}`} value={n.package_code ?? ''}
                      onChange={(e) => setId(n.key, { package_code: e.target.value })} />
                  </label>
                </span>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn px-1.5 py-1 text-xs" data-testid="ui-site-hub-name-add" disabled={names.length >= 20} onClick={addName}>{t('ui.site_hub_name_add')}</button>
          <button type="button" className="btn px-1.5 py-1 text-xs" data-testid="ui-site-hub-names-reset" onClick={() => onChange({ ...value, names: SITE_HUB_NAMES, scopes: [], default_scopes: [] })}>{t('ui.site_hub_names_reset')}</button>
        </div>
      </div>
      <ul className="space-y-1" data-testid="ui-site-hub-scopes">
        {order.map((k, i) => {
          const m = siteHubSubmenus(value.names).find((x) => x.key === k);
          return (
            <li key={k} className="flex items-center gap-2 text-sm" data-testid={`ui-site-hub-scope-${k}`}>
              <button type="button" className="btn px-1.5 py-1" aria-label={t('ui.site_hub_up')} data-testid={`ui-site-hub-up-${k}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
              <button type="button" className="btn px-1.5 py-1" aria-label={t('ui.site_hub_down')} data-testid={`ui-site-hub-down-${k}`} disabled={i === order.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
              <label className="flex items-center gap-1">
                <input type="checkbox" data-testid={`ui-site-hub-default-${k}`} checked={dflt.includes(k)} onChange={(e) => onChange({ ...value, scopes: order, default_scopes: e.target.checked ? [...dflt, k] : dflt.filter((x) => x !== k) })} />
                {siteHubName(value.names, k, ar) || (ar ? m?.ar : m?.en)}
              </label>
            </li>
          );
        })}
      </ul>
      <details className="rounded border border-line px-2 py-1 text-sm">
        <summary className="cursor-pointer">{t('ui.site_hub_hidden', { n: hidden.length })}</summary>
        <div className="mt-1 flex max-h-56 flex-wrap gap-x-4 gap-y-1 overflow-auto">
          {(master?.columns ?? []).map((c) => (
            <label key={c.ord} className="flex items-center gap-1 text-xs">
              <input type="checkbox" data-testid={`ui-site-hub-hide-${c.ord}`} checked={hidden.includes(c.ord)}
                onChange={(e) => onChange({ ...value, hidden_cols: e.target.checked ? [...hidden, c.ord].sort((a, b) => a - b) : hidden.filter((x) => x !== c.ord) })} />
              {(ar && c.name_ar) || c.header}
            </label>
          ))}
        </div>
      </details>
    </fieldset>
  );
}
