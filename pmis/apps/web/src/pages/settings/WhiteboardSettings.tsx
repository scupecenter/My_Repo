import { PenLine } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhiteboardEnabled, useWhiteboardSettings } from '@/api/whiteboards';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings > Screens > Whiteboard (FT-37; migration 8075, contract 0.15.8075). On by default. When on, every signed-in person can draw and save personal boards; off hides the
 * menu entry and refuses saving, and the stored boards stay. A System Admin (or an all-regions settings delegate) changes it with a reason and If-Match; the database audits it.
 */
export function WhiteboardSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useWhiteboardSettings(), set = useSetWhiteboardEnabled();
  const [want, setWant] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="wbset-loading" />;
  const cur = q.data;
  const v = want ?? cur.enabled;
  const dirty = v !== cur.enabled;
  const ro = !cur.can_edit;
  return (
    <section className="card space-y-4 p-4" data-testid="page-whiteboard-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><PenLine size={16} aria-hidden />{t('wb.set_title')}</h2>
        <p className="text-sm text-mute">{t('wb.set_note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="wbset-enabled" disabled={ro} checked={v} onChange={(e) => setWant(e.target.checked)} />
        <span><span className="font-semibold">{t('wb.set_enabled')}</span><span className="block text-xs text-mute">{t('wb.set_enabled_note')}</span></span>
      </label>
      <p className="text-xs text-mute" data-testid="wbset-updated">
        {cur.updated_at ? t('wb.set_updated', { when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('wb.set_never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="wbset-readonly">{t('wb.set_readonly')}</p>
        : <button className="btn btn-accent" data-testid="wbset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wbset-dialog" title={t('wb.set_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ enabled: v, reason, version: cur.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setWant(null); } })}>
          <p className="text-sm text-mute" data-testid="wbset-confirm">{v ? t('wb.set_confirm_on') : t('wb.set_confirm_off')}</p>
        </FormDialog>
      )}
    </section>
  );
}
