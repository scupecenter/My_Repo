import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveWarehouseBinsSetting, useWarehouseBinsSetting } from '@/api/warehouseBins';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings > Registers > Warehouse bins (migration 1491, item 10): the switch for the bin or shelf of an item in one store. Off by default. System Admin only. */
export function WarehouseBinsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWarehouseBinsSetting();
  const save = useSaveWarehouseBinsSetting();
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="wh-bins-settings-loading" />;
  const s = q.data;
  return (
    <section className="card max-w-xl space-y-2 p-4" data-testid="settings-wh-bins">
      <h2 className="font-bold">{t('wh.bins_title')}</h2>
      <p className="text-sm text-mute">{t('wh.bins_note')}</p>
      <p className="text-sm" data-testid="wh-bins-state">{s.enabled ? t('wh.bins_on') : t('wh.bins_off')}</p>
      <button className="btn" data-testid="wh-bins-change" onClick={() => setOpen(true)}>{s.enabled ? t('wh.bins_turn_off') : t('wh.bins_turn_on')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wh-bins-dialog" title={t('wh.bins_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { enabled: !s.enabled, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
