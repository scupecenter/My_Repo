import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { DASH_KEYBOARD_SEED, type UiDashKeyboard } from '@/api/dashKeyboard';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { LoadingSkeleton } from '@/components/States';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Settings > Screens > Dashboard, card (DB-P14, migration 1075): keyboard navigation between cards and a still dashboard. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section dash_keyboard). Display only.
 */
export function DashKeyboardSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiDashKeyboard | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="dkb-error">{errText(q.error, t)}</p>;
  if (!q.data) return <LoadingSkeleton rows={3} />;
  const saved = q.data.sections as unknown as { dash_keyboard?: Partial<UiDashKeyboard> };
  const v: UiDashKeyboard = f ?? { ...DASH_KEYBOARD_SEED, ...saved.dash_keyboard };
  return (
    <section className="card space-y-3 p-4" data-testid="page-dkb">
      <div><h2 className="font-bold">{t('dkb.title')}</h2><p className="text-sm text-mute">{t('dkb.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <PlainInput type="yes_no" code="dkb-card-keys" value={(v.card_keys) ? 'true' : ''} onChange={(nv) => setF({ ...v, card_keys: (nv === 'true') })} disabled={!can} extra={{ testid: "dkb-card-keys" }} />
        {t('dkb.card_keys')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <PlainInput type="yes_no" code="dkb-still" value={(v.still) ? 'true' : ''} onChange={(nv) => setF({ ...v, still: (nv === 'true') })} disabled={!can} extra={{ testid: "dkb-still" }} />
        {t('dkb.still')}
      </label>
      <FieldErr errs={errs} path="/sections/dash_keyboard/card_keys" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="dkb-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="dkb-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="dkb-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dkb-dialog" title={t('dkb.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, dash_keyboard: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
