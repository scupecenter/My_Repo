import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsHealth } from '@/api/dataQuality';

/** 4080: the settings that point at something that no longer exists. Read only; it runs when the button is pressed, never on its own. */
export function SettingsHealth() {
  const { t } = useTranslation();
  const [on, setOn] = useState(false);
  const q = useSettingsHealth(on);
  return (
    <section className="card p-4 space-y-2" data-testid="settings-health">
      <h2 className="text-lg font-semibold">{t('settingsHealth.title')}</h2>
      <p className="text-sm text-mute">{t('settingsHealth.help')}</p>
      <button className="btn" data-testid="settings-health-run" onClick={() => (on ? void q.refetch() : setOn(true))}>{t('settingsHealth.run')}</button>
      {q.isError && <p role="alert">{t('errors.generic')}</p>}
      {q.data && (q.data.rows.length === 0 ? <p className="text-sm text-mute" data-testid="settings-health-clean">{t('settingsHealth.clean')}</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm"><tbody>
          {q.data.rows.map((r, i) => (
            <tr key={i} className="border-t border-line" data-testid="settings-health-row">
              <td className="p-1">{t(`settingsHealth.area.${r.area}`, { defaultValue: r.area })}</td>
              <td className="p-1 mono">{r.ref}</td>
              <td className="p-1">{t(`settingsHealth.problem.${r.problem}`, { defaultValue: r.problem })}</td>
            </tr>))}
        </tbody></table></div>))}
    </section>
  );
}
