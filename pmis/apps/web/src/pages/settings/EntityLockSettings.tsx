import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocksOverview } from '@/api/entityLocks';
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

/** Item 22: every open lock of the register, entity and site-workflow systems in one list (list only; each lock is changed where it is set). */
function LocksOverview() {
  const { t } = useTranslation();
  const q = useLocksOverview();
  const [src, setSrc] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="locks-overview-loading" />;
  const items = q.data.items.filter((i) => !src || i.source === src);
  return (
    <section className="card space-y-2 p-4" data-testid="locks-overview">
      <h2 className="font-bold">{t('entity_locks.overview_title')}</h2>
      <p className="text-sm text-mute">{t('entity_locks.overview_note')}</p>
      <select className="input w-auto" aria-label={t('entity_locks.overview_source')} data-testid="locks-overview-source" value={src} onChange={(e) => setSrc(e.target.value)}>
        <option value="">{t('entity_locks.overview_all')}</option>
        {(['register', 'entity', 'workflow'] as const).map((k) => <option key={k} value={k}>{t(`entity_locks.overview_${k}`)}</option>)}
      </select>
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="locks-overview-empty">{t('entity_locks.overview_none')}</p> : (
        <table className="w-full text-sm"><thead><tr className="text-start text-mute"><th className="text-start">{t('entity_locks.overview_source')}</th><th className="text-start">{t('entity_locks.overview_what')}</th><th className="text-start">{t('entity_locks.overview_reason')}</th><th className="text-start">{t('entity_locks.overview_by')}</th><th className="text-start">{t('entity_locks.overview_at')}</th></tr></thead>
          <tbody>{items.map((i, n) => (
            <tr key={`${i.source}-${i.scope}-${i.target_id ?? i.field ?? n}-${n}`} data-testid="locks-overview-row">
              <td>{t(`entity_locks.overview_${i.source}`)} · {t(`entity_locks.overview_scope_${i.scope}`)}</td>
              <td className="mono">{i.label ?? i.kind}</td><td>{i.reason}</td><td>{i.by ?? ''}</td><td>{String(i.at).slice(0, 16).replace('T', ' ')}</td>
            </tr>))}</tbody></table>
      )}
    </section>
  );
}

/** Settings > Documents > Locks (migration 1470, ENG-10): switch the locks of sites and of document slots on or off (both off by default). System Admin only. */
export function EntityLockSettings() {
  const { t } = useTranslation();
  const q = useEntityLockSettings();
  if (!q.data) return <QueryFallback queries={[q]} testid="entity-lock-settings-loading" />;
  return (
    <div className="space-y-4" data-testid="settings-entity-locks">
      <p className="text-sm text-mute">{t('entity_locks.setting_note')}</p>
      <KindCard kind="site" s={q.data.site} />
      <KindCard kind="document" s={q.data.document} />
      <LocksOverview />
    </div>
  );
}
