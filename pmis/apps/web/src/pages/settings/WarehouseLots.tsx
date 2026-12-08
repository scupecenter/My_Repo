import { Boxes } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWarehouseLots, useWarehouseLots } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings, Registers, Warehouse lots (migration 1510, contract 0.15.1510): lots with an expiry date per lot and first-expiry-first. Off by default. While it is off
import { UnsavedGuard } from '@/lib/unsavedGuard';
 * Settings, Registers, Warehouse lots (migration 3822, contract 0.15.3822): lots with an expiry date per lot and first-expiry-first. Off by default. While it is off
 * the warehouse screens show nothing about lots and the database refuses the lots of a line. Everyone reads the state; only a System Admin changes it, with a reason and a
 * step-up, and the change is audited. Turning it off keeps the recorded lots; they are hidden until it is on again.
 */
export function WarehouseLots() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useWarehouseLots(), set = useSetWarehouseLots();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="whlots-loading" />;
  const cur = q.data;
  const v = draft ?? cur.enabled;
  const dirty = v !== cur.enabled;
  const ro = !cur.can_edit;
  return (
    <section className="card space-y-4 p-4" data-testid="page-warehouse-lots">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Boxes size={16} aria-hidden />{t('whlots.title')}</h2>
        <p className="text-sm text-mute">{t('whlots.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm" title={t('whlots.hint')}>
        <input type="checkbox" className="mt-1" data-testid="whlots-enabled" checked={v} disabled={ro} title={t('whlots.hint')} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t('whlots.enabled')}</span>
          {cur.enabled && <span className="chip ms-2 bg-state-locked-bg text-state-locked-fg" data-testid="whlots-in-force">{t('seclocks.in_force')}</span>}
          <span className="block text-xs text-mute">{t('whlots.enabled_note')}</span>
        </span>
      </label>
      <p className="text-xs text-mute" data-testid="whlots-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('whlots.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="whlots-readonly">{t('whlots.readonly')}</p>
        : <button className="btn btn-accent" data-testid="whlots-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whlots-dialog" title={t('whlots.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="whlots-confirm">{t('whlots.confirm', { state: t(v ? 'locks.on' : 'locks.off') })}</p>
        </FormDialog>
      )}
    </section>
  );
}
