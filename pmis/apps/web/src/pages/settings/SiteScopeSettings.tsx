import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRoles } from '@/api/sites';
import { SITE_SCOPE_SEED, type SiteScopeMode, type UiSiteScope } from '@/api/siteScope';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > Site scope: the site scope of each role (all sites of its regions, or only the sites assigned in the Daily Plan; the Site Engineer roles default to assigned) and
 * how many days around the plan date a site stays visible. Saved with a reason, If-Match and an audit row (ui.features, section site_scope).
 */
export function SiteScopeSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const roles = useRoles();
  const [f, setF] = useState<UiSiteScope | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="sscope-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { site_scope?: Partial<UiSiteScope> };
  const v: UiSiteScope = f ?? { ...SITE_SCOPE_SEED, ...saved.site_scope };
  const num = (k: 'window_days_back' | 'window_days_ahead', min: number, max: number) => (
    <label className="block text-sm font-semibold">{t(`sscope.${k}`)}
      <input type="number" min={min} max={max} disabled={!can} className="input mt-1 w-28 font-normal" data-testid={`sscope-${k}`} value={v[k]}
        onChange={(e) => setF({ ...v, [k]: e.target.value === '' ? 0 : Number(e.target.value) })} />
      <span className="block text-xs font-normal text-mute">{t('rules.range', { min, max })}</span>
      <FieldErr errs={errs} path={`/sections/site_scope/${k}`} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-sscope">
      <div><h2 className="font-bold">{t('sscope.title')}</h2><p className="text-sm text-mute">{t('sscope.note')}</p></div>
      <fieldset className="space-y-2" disabled={!can}>
        <legend className="text-sm font-semibold">{t('sscope.roles')}</legend>
        <p className="text-xs text-mute">{t('sscope.roles_hint')}</p>
        {(roles.data ?? []).map((r) => (
          <label key={r.code} className="flex items-center gap-3 text-sm">
            <span className="w-56">{(i18n.language === 'ar' && r.name_ar) || r.name_en}</span>
            <select className="input w-auto" data-testid={`sscope-mode-${r.code}`} value={v.role_modes[r.code] ?? 'all'}
              onChange={(e) => setF({ ...v, role_modes: { ...v.role_modes, [r.code]: e.target.value as SiteScopeMode } })}>
              <option value="all">{t('sscope.mode_all')}</option>
              <option value="assigned">{t('sscope.mode_assigned')}</option>
            </select>
          </label>
        ))}
        <FieldErr errs={errs} path="/sections/site_scope/role_modes" />
      </fieldset>
      {num('window_days_back', 0, 30)}
      {num('window_days_ahead', 0, 60)}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="sscope-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="sscope-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="sscope-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sscope-dialog" title={t('sscope.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, site_scope: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
