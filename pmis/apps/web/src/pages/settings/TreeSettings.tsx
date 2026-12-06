import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { UI_TREE_SEED, type UiTree } from '@/api/uiTree';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Settings > Screens > Interface, second card (L-Tree batch 1c, migration 1371): the per-screen switch of the Library side tree.
 * Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section tree). Display only:
 * the tree shows only rows the caller may already read.
 */
export function TreeSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiTree | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="utree-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { tree?: Partial<UiTree> };
  const v: UiTree = f ?? { ...UI_TREE_SEED, ...saved.tree };
  const row = (k: keyof UiTree) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" disabled={!can} data-testid={`utree-${k}`} checked={v[k]} onChange={(e) => setF({ ...v, [k]: e.target.checked })} />
      {t(`utree.${k}`)}
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-utree">
      <div><h2 className="font-bold">{t('utree.title')}</h2><p className="text-sm text-mute">{t('utree.note')}</p></div>
      {row('archive')}
      {row('media')}
      {row('forms')}
      {row('site_documents')}
      <FieldErr errs={errs} path="/sections/tree/archive" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="utree-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="utree-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="utree-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="utree-dialog" title={t('utree.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, tree: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
