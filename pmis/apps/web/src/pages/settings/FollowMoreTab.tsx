import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { FOLLOW_MORE_KINDS, FOLLOW_MORE_SEED, type UiFollowMore } from '@/api/followMore';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * The Follow content of the notifications screen (R6, migration 1571): one switch and one switch per kind (snag, issue, risk). Off by default.
 * Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section follow_more).
 * The tab is wired into the screen by the owner of that screen; this file only holds the content.
 */
export function FollowMoreTab() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiFollowMore | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="follow-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { follow_more?: Partial<UiFollowMore> };
  const v: UiFollowMore = f ?? { ...FOLLOW_MORE_SEED, ...saved.follow_more };
  const set = (p: Partial<UiFollowMore>) => setF({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-follow-more">
      <div><h2 className="font-bold">{t('followMore.title')}</h2><p className="text-sm text-mute">{t('followMore.note')}</p></div>
      <div className="space-y-2" title={t('followMore.enabled_hint')}>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="follow-enabled" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          {t('followMore.enabled')}
        </label>
        <p className="text-xs text-mute">{t('followMore.enabled_hint')}</p>
        {FOLLOW_MORE_KINDS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can || !v.enabled} data-testid={`follow-${k}`} checked={v[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<UiFollowMore>)} />
            {t(`followMore.${k}`)}
          </label>
        ))}
        <FieldErr errs={errs} path="/sections/follow_more/enabled" />
      </div>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="follow-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="follow-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="follow-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="follow-dialog" title={t('followMore.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, follow_more: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
