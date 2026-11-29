import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { COMMENT_RESOLVE_SEED, type UiCommentResolve } from '@/api/commentResolve';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Alerts > Comment threads, second card (N-062, migration 1049): whether a resolved thread is shown collapsed and whether a comment list opens on the
 * open threads only. Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section comment_resolve). Display only.
 */
export function CommentResolveSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiCommentResolve | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="crs-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { comment_resolve?: Partial<UiCommentResolve> };
  const v: UiCommentResolve = f ?? { ...COMMENT_RESOLVE_SEED, ...saved.comment_resolve };
  return (
    <section className="card space-y-3 p-4" data-testid="page-crs">
      <div><h2 className="font-bold">{t('crs.title')}</h2><p className="text-sm text-mute">{t('crs.note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="crs-collapse" checked={v.collapse} onChange={(e) => setF({ ...v, collapse: e.target.checked })} />
        {t('crs.collapse')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="crs-open-only" checked={v.open_only} onChange={(e) => setF({ ...v, open_only: e.target.checked })} />
        {t('crs.open_only')}
      </label>
      <FieldErr errs={errs} path="/sections/comment_resolve/collapse" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="crs-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="crs-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="crs-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="crs-dialog" title={t('crs.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, comment_resolve: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
