import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRoles } from '@/api/sites';
import { useDashboardSettings } from '@/api/dashboardSettings';
import { DASH_ROLE_VIEWS_SEED, type DashRoleView, type UiDashRoleViews } from '@/api/dashRoleViews';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { DASH_TABS, type DashTab } from '../dashboardTabs';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Dashboard, per-role views (FINAL-D5, migration 1291): which dashboard parts (PMO, CW, TE) and which cards each role is shown.
 * A role with no entry sees everything. Layout only: it narrows what the role's own tab grants already allow, and never widens it.
 * Saved with a reason, If-Match and an audit row (ui.features, section dash_role_views). Off by default.
 */
export function DashRoleViewsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const roles = useRoles().data ?? [];
  const cat = useDashboardSettings().data?.catalogue.cards ?? [];
  const [f, setF] = useState<UiDashRoleViews | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="drv-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { dash_role_views?: Partial<UiDashRoleViews> };
  const v: UiDashRoleViews = f ?? { ...DASH_ROLE_VIEWS_SEED, ...saved.dash_role_views };
  const setRole = (code: string, e: DashRoleView | null) => {
    const next = { ...v.roles };
    if (e) next[code] = e; else delete next[code];
    setF({ ...v, roles: next });
  };
  const label = (c: { label_en: string; label_ar: string }) => (i18n.language === 'ar' && c.label_ar) || c.label_en;
  return (
    <section className="card space-y-3 p-4" data-testid="page-drv">
      <div><h2 className="font-bold">{t('drv.title')}</h2><p className="text-sm text-mute">{t('drv.note')}</p></div>
      <label className="flex items-center gap-2 text-sm" title={t('drv.enabled_hint')}>
        <input type="checkbox" disabled={!can} data-testid="drv-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
        {t('drv.enabled')}
      </label>
      <ul className="space-y-2">
        {roles.map((r) => {
          const e = v.roles[r.code];
          return (
            <li key={r.code} className="rounded border border-line p-2 text-sm" data-testid={`drv-role-${r.code}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold">{(i18n.language === 'ar' && r.name_ar) || r.name_en}</span>
                <label className="flex items-center gap-1" title={t('drv.restrict_hint')}>
                  <input type="checkbox" disabled={!can} data-testid={`drv-restrict-${r.code}`} checked={!!e}
                    onChange={(ev) => setRole(r.code, ev.target.checked ? { tabs: [...DASH_TABS], hidden: {} } : null)} />
                  {t('drv.restrict')}
                </label>
                {!e && <span className="text-mute">{t('drv.full')}</span>}
                {e && DASH_TABS.map((k: DashTab) => (
                  <label key={k} className="flex items-center gap-1" title={t('drv.tab_hint')}>
                    <input type="checkbox" disabled={!can} data-testid={`drv-tab-${r.code}-${k}`} checked={e.tabs.includes(k)}
                      onChange={(ev) => {
                        const tabs = DASH_TABS.filter((x: DashTab) => (x === k ? ev.target.checked : e.tabs.includes(x)));
                        if (tabs.length > 0) setRole(r.code, { ...e, tabs });
                      }} />
                    {t(`dashSettings.tab_${k}`)}
                  </label>
                ))}
              </div>
              {e && cat.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-mute">{t('drv.cards')}</summary>
                  {e.tabs.map((k) => (
                    <fieldset key={k} className="mt-1"><legend className="text-xs font-semibold">{t(`dashSettings.tab_${k}`)}</legend>
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {cat.map((c) => (
                          <label key={c.code} className="flex items-center gap-1" title={t('drv.card_hint')}>
                            <input type="checkbox" disabled={!can} data-testid={`drv-hide-${r.code}-${k}-${c.code}`} checked={(e.hidden?.[k] ?? []).includes(c.code)}
                              onChange={(ev) => {
                                const cur = e.hidden?.[k] ?? [];
                                const nx = ev.target.checked ? [...cur, c.code] : cur.filter((x) => x !== c.code);
                                setRole(r.code, { ...e, hidden: { ...e.hidden, [k]: nx } });
                              }} />
                            {label(c)}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </details>
              )}
            </li>
          );
        })}
      </ul>
      <FieldErr errs={errs} path="/sections/dash_role_views/roles" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="drv-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="drv-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="drv-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="drv-dialog" title={t('drv.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_role_views: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
