import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEntityLockSettings, useSetEntityLockSetting, type EntityLockSetting } from '@/api/entityLockSettings';
import { EntityColumnLocks } from '@/components/EntityLocks';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const SITE_COLUMNS = ['name', 'name_ar', 'latitude', 'longitude', 'region_id', 'cluster_code'] as const;

function KindCard({ kind, s }: { kind: 'site' | 'document'; s: EntityLockSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetEntityLockSetting(kind);
  const [open, setOpen] = useState(false);
  return (
    <section className="card space-y-2 p-4" data-testid={`entity-lock-${kind}-card`}>
      <h2 className="font-bold">{t(`entity_locks.setting_${kind}_label`)}</h2>
      <p className="text-sm text-mute">{t(`entity_locks.setting_${kind}_hint`)}</p>
      <p className="text-sm" data-testid={`entity-lock-${kind}-state`}>{s.enabled ? t('entity_locks.setting_on') : t('entity_locks.setting_off')}</p>
      <button className="btn" data-testid={`entity-lock-${kind}-change`} onClick={() => setOpen(true)}>{s.enabled ? t('entity_locks.setting_turn_off') : t('entity_locks.setting_turn_on')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`entity-lock-${kind}-dialog`} title={t(`entity_locks.setting_${kind}_label`)} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: s.version, body: { enabled: !s.enabled, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
      {kind === 'site' && s.enabled && (
        <EntityColumnLocks kind="site" testid="entity-lock-site-columns" options={SITE_COLUMNS.map((c) => ({ code: c, label: c }))} />
      )}
    </section>
  );
}

/** Settings > Documents > Locks (migration 1462, ENG-10): switch the locks of sites and of document slots on or off (both off by default). System Admin only. */
export function EntityLockSettings() {
  const { t } = useTranslation();
  const q = useEntityLockSettings();
  if (!q.data) return <QueryFallback queries={[q]} testid="entity-lock-settings-loading" />;
  return (
    <div className="space-y-4" data-testid="settings-entity-locks">
      <p className="text-sm text-mute">{t('entity_locks.setting_note')}</p>
      <KindCard kind="site" s={q.data.site} />
      <KindCard kind="document" s={q.data.document} />
    </div>
  );
}
