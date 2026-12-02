import { MapPin } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetStatusSiteLink, useStatusSiteLink } from '@/api/x';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Screens > Weekly status (gap 28; migration 4230, contract 0.15.4230). Off by default. When on, a weekly status update
 * can name one site (a region update only a site of its region); the update lists it and the list filters by it. A System Admin or
 * an all-regions delegate of admin.settings changes it with a reason and a step-up (audited).
 */
export function StatusSiteLinkSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useStatusSiteLink(), set = useSetStatusSiteLink();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="statuslink-loading" />;
  const cur = q.data;
  const v = draft ?? cur.enabled;
  const dirty = v !== cur.enabled;
  const ro = !cur.can_edit;
  return (
    <section className="card space-y-4 p-4" data-testid="page-status-site-link">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><MapPin size={16} aria-hidden />{t('statuslink.title')}</h2>
        <p className="text-sm text-mute">{t('statuslink.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="statuslink-enabled" disabled={ro} checked={v} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t('statuslink.enabled')}</span><span className="block text-xs text-mute">{t('statuslink.enabled_note')}</span></span>
      </label>
      <p className="text-xs text-mute" data-testid="statuslink-updated">
        {cur.updated_by && cur.updated_at ? t('statuslink.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('statuslink.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="statuslink-readonly">{t('statuslink.readonly')}</p>
        : <button className="btn btn-accent" data-testid="statuslink-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('statuslink.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, enabled: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="statuslink-dialog" title={t('statuslink.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="statuslink-confirm">{t('statuslink.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
