import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCountsSetting, useSaveCountsSetting, type CountsSetting } from '@/api/warehouseCounts';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

type Key = 'enabled' | 'freeze' | 'require_reason';

/** Settings > Registers > Cycle counting (migration 3520, WH-CNT): the switch (off by default), the freeze and the reason rule. System Admin; every change has a reason and is audited. */
export function WarehouseCountsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCountsSetting();
  const save = useSaveCountsSetting();
  const [change, setChange] = useState<Key | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="wh-counts-settings-loading" />;
  const s: CountsSetting = q.data;
  const rows: { key: Key; on: boolean; label: string; note: string }[] = [
    { key: 'enabled', on: s.enabled, label: t('wh.cnt_set_enabled'), note: t('wh.cnt_note') },
    { key: 'freeze', on: s.freeze, label: t('wh.cnt_set_freeze'), note: t('wh.cnt_set_freeze_note') },
    { key: 'require_reason', on: s.require_reason, label: t('wh.cnt_set_reason'), note: t('wh.cnt_set_reason_note') },
  ];
  return (
    <section className="card max-w-xl space-y-3 p-4" data-testid="settings-wh-counts">
      <h2 className="font-bold">{t('wh.cnt_title')}</h2>
      {rows.map((r) => (
        <div key={r.key} className="space-y-1 border-b border-line pb-2">
          <p className="font-medium">{r.label}</p>
          <p className="text-sm text-mute">{r.note}</p>
          <p className="text-sm" data-testid={`wh-counts-state-${r.key}`}>{r.on ? t('wh.cnt_on') : t('wh.cnt_off')}</p>
          <button className="btn" data-testid={`wh-counts-change-${r.key}`} onClick={() => setChange(r.key)}>{r.on ? t('wh.bins_turn_off') : t('wh.bins_turn_on')}</button>
        </div>
      ))}
      {change && (
        <FormDialog open onClose={() => setChange(null)} testid="wh-counts-dialog" title={t('wh.cnt_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { [change]: !s[change], reason } }, { onSuccess: () => { toast(t('settings.audited')); setChange(null); } })} />
      )}
    </section>
  );
}
