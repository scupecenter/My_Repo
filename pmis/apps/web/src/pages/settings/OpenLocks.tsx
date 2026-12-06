import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOpenLocks } from '@/api/settings';
import { QueryFallback } from '@/components/States';

/**
 * Settings, Security, Open locks (contract 0.15.4840, U-09 step 5): every open lock of every store in one list, from the view `locks_open`. Read only: a lock is
 * changed where it was set, so each kind keeps its own right, reason, step-up and audit.
 */
export function OpenLocks() {
  const { t } = useTranslation();
  const [kind, setKind] = useState('');
  const q = useOpenLocks(kind);
  if (!q.data) return <section className="card p-4" data-testid="page-open-locks"><QueryFallback queries={[q]} testid="ol-loading" /></section>;
  const { items, truncated } = q.data;
  const kinds = [...new Set([...items.map((i) => i.kind), ...(kind ? [kind] : [])])].sort();
  return (
    <section className="card space-y-3 p-4" data-testid="page-open-locks">
      <h2 className="font-bold">{t('settings.openLocks_title')}</h2>
      <p className="text-sm text-mute">{t('settings.openLocks_note')}</p>
      <label className="flex items-center gap-2 text-sm">
        <span>{t('settings.openLocks_kind')}</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="ol-kind">
          <option value="">{t('settings.openLocks_all')}</option>
          {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <span className="text-mute" data-testid="ol-count">{t('settings.openLocks_count', { count: items.length })}</span>
      </label>
      {truncated && <p className="text-sm text-warn" data-testid="ol-truncated">{t('settings.openLocks_truncated')}</p>}
      {items.length === 0 ? <p className="text-sm text-mute" data-testid="ol-empty">{t('settings.openLocks_empty')}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="ol-table">
            <thead><tr className="text-start">
              <th className="p-2 text-start">{t('settings.openLocks_kind')}</th><th className="p-2 text-start">{t('settings.openLocks_target')}</th><th className="p-2 text-start">{t('settings.openLocks_scope')}</th>
              <th className="p-2 text-start">{t('settings.openLocks_reason')}</th><th className="p-2 text-start">{t('settings.openLocks_by')}</th><th className="p-2 text-start">{t('settings.openLocks_at')}</th>
            </tr></thead>
            <tbody>
              {items.map((i, n) => (
                <tr key={`${i.kind}:${i.target}:${n}`} data-testid={`ol-row-${i.kind}-${n}`}>
                  <td className="p-2"><span className="chip">{i.kind}</span></td><td className="mono p-2">{i.target}</td><td className="p-2">{i.scope ?? ''}</td>
                  <td className="p-2">{i.reason ?? ''}</td><td className="mono p-2">{i.locked_by ?? ''}</td><td className="p-2">{i.locked_at.slice(0, 16).replace('T', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
