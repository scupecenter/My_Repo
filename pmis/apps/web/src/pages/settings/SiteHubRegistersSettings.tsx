import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures } from '@/api/uiFeatures';
import { QueryFallback } from '@/components/States';
import { SiteHubEditor } from '@/components/SiteHubEditor';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { SITE_HUB_NAMES } from '@/lib/siteMasterMenus';
import { FieldErr } from './Calendar';

type Hub = NonNullable<UiFeatures['site_hub']>;

/**
 * Settings > Registers > Site Hub: the ONE place the Site Hub lists are defined (standard and additional lists,
 * each bound by register/field/stage/package identifiers). It edits the `site_hub` section of the same guarded
 * ui.features setting through the same save door (reason, If-Match, audit); every other section is sent back
 * exactly as read. Screens > Interface and Workflow > Columns link here and to the register columns editor
 * instead of defining anything themselves.
 */
export function SiteHubRegistersSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [hub, setHub] = useState<Hub | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="site-hub-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const sections: UiFeatures = { ...UI_FEATURES_SEED, ...q.data.sections };
  const value: Hub = hub ?? sections.site_hub ?? { pinned: 2, scopes: [], default_scopes: [], hidden_cols: [], names: SITE_HUB_NAMES };
  return (
    <section className="card space-y-3 p-4" data-testid="page-site-hub-registers">
      <div>
        <h2 className="font-bold">{t('ui.site_hub')}</h2>
        <p className="text-sm text-mute">{t('ui.site_hub_registers_hint')}</p>
        <p className="text-sm">
          <Link to="/admin/settings/registers/columns" className="text-accentText underline" data-testid="site-hub-columns-link">{t('ui.site_hub_columns_link')}</Link>
        </p>
      </div>
      <SiteHubEditor value={value} disabled={!can} onChange={(h) => setHub({ pinned: h.pinned ?? 2, scopes: h.scopes ?? [], default_scopes: h.default_scopes ?? [], hidden_cols: h.hidden_cols ?? [], names: h.names ?? value.names ?? SITE_HUB_NAMES })} />
      <FieldErr errs={errs} path="/sections/site_hub" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="site-hub-save" data-sui-save="" disabled={!hub} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="site-hub-discard" disabled={!hub} onClick={() => setHub(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="site-hub-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="site-hub-dialog" title={t('ui.site_hub')} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...sections, site_hub: value }, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setHub(null); } })} />
      )}
    </section>
  );
}
