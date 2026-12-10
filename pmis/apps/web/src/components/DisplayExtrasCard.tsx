import { useTranslation } from 'react-i18next';
import { useSetComfortDefaults, useComfortDefaults } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { clearExtra, setExtra, UI_EXTRAS, useAdminDefault, useExtra, useOwnExtra, type UiExtra } from '@/lib/uiExtras';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';

function Row({ k }: { k: UiExtra }) {
  const { t } = useTranslation();
  const on = useExtra(k);
  const own = useOwnExtra(k);
  const def = useAdminDefault(k);
  return (
    <div className="flex flex-wrap items-start gap-2 text-sm">
      <label className="flex min-w-0 flex-1 items-start gap-2" title={t(`ui.extra_${k}_hint`)}>
        <input type="checkbox" className="mt-1" data-testid={`ui-extra-${k}`} checked={on} onChange={(e) => setExtra(k, e.target.checked)} />
        <span><span className="font-semibold">{t(`ui.extra_${k}`)}</span><span className="block text-xs text-mute">{t(`ui.extra_${k}_hint`)}</span>
          <span className="block text-xs text-mute" data-testid={`ui-extra-${k}-source`}>{own ? t('ui.extra_own', { v: t(def ? 'ui.extra_on' : 'ui.extra_off') }) : t('ui.extra_default', { v: t(def ? 'ui.extra_on' : 'ui.extra_off') })}</span></span>
      </label>
      {own && <button className="btn min-h-8" data-testid={`ui-extra-${k}-reset`} aria-label={`${t('ui.extra_reset')}: ${t(`ui.extra_${k}`)}`} onClick={() => clearExtra(k)}>{t('ui.extra_reset')}</button>}
    </div>
  );
}

/**
 * Settings > Screens > Interface > "On this device": personal switches for the small display features. Anyone may change them; they affect only this browser. A switch a person has not touched
 * follows the admin default (ComfortDefaultsCard); "Use the default" gives the choice back.
 */
export function DisplayExtrasCard() {
  const { t } = useTranslation();
  return (
    <section className="card space-y-3 p-4" data-testid="ui-extras">
      <h2 className="text-base font-semibold">{t('ui.extras_title')}</h2>
      <p className="text-xs text-mute">{t('ui.extras_note')}</p>
      {UI_EXTRAS.map((k) => <Row key={k} k={k} />)}
    </section>
  );
}

type Draft = Record<UiExtra, boolean>;

/**
 * Settings > Screens > Interface > "Default for everyone" (migration 1622, setting ui.comfort_defaults). A System Admin sets what each comfort switch is for people who have not chosen for
 * their own device. A person's own choice still wins. Saved with a reason and a step-up (audited). Everyone else sees the values, read only.
 */
export function ComfortDefaultsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useComfortDefaults(), set = useSetComfortDefaults();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const cur = q.data.values as Draft;
  const v: Draft = draft ?? cur;
  // Only the switches the server holds a default for (the ones off by default, or without a stored default, stay device-only).
  const keys = UI_EXTRAS.filter((k) => typeof cur[k] === 'boolean');
  const changed = keys.filter((k) => v[k] !== cur[k]);
  const dirty = changed.length > 0;
  const ro = !q.data.can_edit;
  const patch = Object.fromEntries(changed.map((k) => [k, v[k]]));
  return (
    <section className="card space-y-3 p-4" data-testid="ui-comfort-defaults">
      <div>
        <h2 className="text-base font-semibold">{t('ui.comfort_title')}</h2>
        <p className="text-xs text-mute">{t('ui.comfort_note')}</p>
      </div>
      {keys.map((k) => (
        <label key={k} className="flex items-start gap-2 text-sm" title={t(`ui.extra_${k}_hint`)}>
          <input type="checkbox" className="mt-1" data-testid={`ui-comfort-${k}`} disabled={ro} checked={v[k]} onChange={(e) => setDraft({ ...v, [k]: e.target.checked })} />
          <span><span className="font-semibold">{t(`ui.extra_${k}`)}</span><span className="block text-xs text-mute">{t(`ui.extra_${k}_hint`)}</span></span>
        </label>
      ))}
      {ro
        ? <p className="text-xs text-mute" data-testid="ui-comfort-readonly">{t('ui.comfort_readonly')}</p>
        : <Tip text={t('ui.comfort_save_tip')}><button className="btn btn-accent" data-testid="ui-comfort-save" disabled={!dirty} aria-label={t('common.save')} onClick={() => setOpen(true)}>{t('common.save')}</button></Tip>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('ui.comfort_title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data.version, values: patch, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ui-comfort-dialog" title={t('ui.comfort_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data.version, values: patch, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="ui-comfort-confirm">{t('ui.comfort_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
