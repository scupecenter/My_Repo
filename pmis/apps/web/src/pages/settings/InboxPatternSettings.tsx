import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { INBOX_PATTERN_SEED, type UiInboxPattern } from '@/api/inboxPattern';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > View switch: the calendar view a screen opens with, and whether a screen keeps the last view a person chose (on that
 * device). Saved with a reason, If-Match and an audit row, like the other interface features (ui.features, section inbox_pattern). Display only.
 */
export function InboxPatternSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<UiInboxPattern | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="ips-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { inbox_pattern?: Partial<UiInboxPattern> };
  const v: UiInboxPattern = f ?? { ...INBOX_PATTERN_SEED, ...saved.inbox_pattern };
  return (
    <div className="space-y-4" data-testid="page-ips">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('ips.title')}</h2><p className="text-sm text-mute">{t('ips.note')}</p></div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ips-preview" checked={v.preview} onChange={(e) => setF({ ...v, preview: e.target.checked })} />
          {t('ips.preview')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ips-auto" checked={v.auto_select} onChange={(e) => setF({ ...v, auto_select: e.target.checked })} />
          {t('ips.auto_select')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ips-tasks" checked={v.tasks} onChange={(e) => setF({ ...v, tasks: e.target.checked })} />
          {t('ips.tasks')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ips-requests" checked={v.requests} onChange={(e) => setF({ ...v, requests: e.target.checked })} />
          {t('ips.requests')}
        </label>
        <FieldErr errs={errs} path="/sections/inbox_pattern/preview" />
      </section>
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="ips-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="ips-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="ips-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ips-dialog" title={t('ips.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, inbox_pattern: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}
