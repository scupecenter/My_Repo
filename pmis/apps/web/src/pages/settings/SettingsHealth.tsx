import { useTranslation } from 'react-i18next';
import { useCredentialRotationHealth, useRecordCredentialRotation, useSecurityPreflight, useSettingsRegistry, useSettingsRegistryCompleteness } from '@/api/settingsRegistry';
import { QueryFallback } from '@/components/States';

/**
 * Settings > Data > Settings health: completeness of the settings registry at a glance —
 * percentage of keys with a screen, percentage of switches verified off by default, and the
 * screen-less keys list. Read-only; fixing a key happens in its own settings door.
 */
export function SettingsHealth() {
  const { t } = useTranslation();
  const q = useSettingsRegistry();
  const c = useSettingsRegistryCompleteness();
  const rot = useCredentialRotationHealth();
  const recordRotation = useRecordCredentialRotation();
  const preflight = useSecurityPreflight();
  if (!q.data) return <QueryFallback queries={[q]} testid="settings-health-loading" />;
  const items = q.data.items;
  const total = items.length;
  const withScreen = items.filter((i) => i.screen).length;
  const bools = items.filter((i) => i.kind === 'bool');
  const offDefault = bools.filter((i) => i.default === false).length;
  const pct = (n: number, d: number) => (d === 0 ? 100 : Math.round((n / d) * 100));
  const screenLess = items.filter((i) => !i.screen).map((i) => i.key);
  return (
    <section className="card space-y-3 p-4" data-testid="page-settings-health">
      <div>
        <h2 className="font-bold">{t('settingsHealthSet.title')}</h2>
        <p className="text-sm text-mute">{t('settingsHealthSet.note')}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded border border-line p-3" data-testid="settings-health-screen-pct">
          <p className="text-2xl font-bold">{pct(withScreen, total)}%</p>
          <p className="text-sm text-mute">{t('settingsHealthSet.with_screen', { n: withScreen, total })}</p>
        </div>
        <div className="rounded border border-line p-3" data-testid="settings-health-off-pct">
          <p className="text-2xl font-bold">{pct(offDefault, bools.length)}%</p>
          <p className="text-sm text-mute">{t('settingsHealthSet.off_default', { n: offDefault, total: bools.length })}</p>
        </div>
        <div className="rounded border border-line p-3" data-testid="settings-health-complete">
          <p className="text-2xl font-bold">{c.data ? (c.data.complete ? t('settingsHealthSet.complete_yes') : t('settingsHealthSet.complete_no')) : '…'}</p>
          <p className="text-sm text-mute">{t('settingsHealthSet.completeness')}</p>
        </div>
      </div>
      <div data-testid="settings-health-credential-rotation">
        <h3 className="font-semibold">{t('settingsHealthSet.credential_rotation')} ({rot.data?.affected_count ?? '…'})</h3>
        {!rot.data
          ? <p className="text-sm text-mute">{t('settingsHealthSet.credential_rotation_loading')}</p>
          : rot.data.affected_count === 0
            ? <p className="text-sm text-mute" data-testid="settings-health-rotation-none">{t('settingsHealthSet.credential_rotation_none')}</p>
            : <>
                <p className="text-sm">{t('settingsHealthSet.credential_rotation_action')}</p>
                <ul className="mt-1 space-y-1 text-sm" data-testid="settings-health-rotation-keys">
                  {rot.data.keys_to_rotate.map((k) => (
                    <li key={k} className="mono">
                      {k}{' '}
                      <button type="button" className="btn btn-sm" data-testid={`settings-health-rotation-record-${k}`}
                        disabled={recordRotation.isPending}
                        onClick={() => recordRotation.mutate(k)}>
                        {t('settingsHealthSet.credential_rotation_record')}
                      </button>
                    </li>
                  ))}
                </ul>
              </>}
      </div>
      <div data-testid="settings-health-security-preflight">
        <h3 className="font-semibold">{t('settingsHealthSet.preflight', { defaultValue: 'Security preflight (KEK / trust bundle)' })}: {preflight.data ? (preflight.data.ok ? 'PASS' : 'FAIL') : '…'}</h3>
        {preflight.data && (
          <ul className="mt-1 space-y-1 text-sm">
            {preflight.data.checks.map((c) => (
              <li key={c.name}>{c.name}: {c.status}{c.kek_version ? ` · v${c.kek_version}` : ''} · {c.detail}</li>
            ))}
          </ul>
        )}
        {rot.data?.metadata && rot.data.metadata.length > 0 && (
          <table className="mt-2 w-full text-sm" data-testid="settings-health-rotation-metadata">
            <thead><tr>
              <th className="text-start">{t('settingsHealthSet.meta_name', { defaultValue: 'Name' })}</th>
              <th className="text-start">{t('settingsHealthSet.meta_status', { defaultValue: 'Status' })}</th>
              <th className="text-start">kek_version</th>
              <th className="text-start">{t('settingsHealthSet.meta_last_rotation', { defaultValue: 'Last rotation' })}</th>
            </tr></thead>
            <tbody>
              {rot.data.metadata.map((m) => (
                <tr key={m.name}><td className="mono">{m.name}</td><td>{m.status}</td><td>{m.kek_version ?? '—'}</td><td>{m.last_rotation}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div>
        <h3 className="font-semibold">{t('settingsHealthSet.screen_less')} ({screenLess.length})</h3>
        {screenLess.length === 0
          ? <p className="text-sm text-mute" data-testid="settings-health-none">{t('settingsHealthSet.none')}</p>
          : <ul className="mt-1 space-y-1 text-sm" data-testid="settings-health-screen-less">{screenLess.map((k) => <li key={k} className="mono">{k}</li>)}</ul>}
      </div>
    </section>
  );
}
