import { useTranslation } from 'react-i18next';

/**
 * C2-4: the list of the Settings keyboard shortcuts, shown on the Interface settings page
 * (Screens > Interface — the settings of the settings surface until the dedicated page lands).
 * The shortcuts themselves live in `src/lib/settingsShortcuts.ts` and are mounted once in the
 * Settings layout, so they work from every settings page. Web only: there is no keyboard on
 * mobile, so the visible Save button keeps its behaviour there.
 */
export function SettingsShortcutsList() {
  const { t } = useTranslation();
  return (
    <section className="card space-y-3 p-4" data-testid="settings-shortcuts">
      <div>
        <h2 className="font-bold">{t('settingsShortcuts.title')}</h2>
        <p className="text-sm text-mute">{t('settingsShortcuts.note')}</p>
      </div>
      <ul className="space-y-2 text-sm">
        <li className="flex flex-wrap items-center gap-2" data-testid="settings-shortcut-save">
          <kbd className="chip bg-card2 font-mono text-xs" dir="ltr">{t('settingsShortcuts.save_keys')}</kbd>
          <span>{t('settingsShortcuts.save')}</span>
        </li>
        <li className="flex flex-wrap items-center gap-2" data-testid="settings-shortcut-open">
          <kbd className="chip bg-card2 font-mono text-xs" dir="ltr">{t('settingsShortcuts.open_keys')}</kbd>
          <span>{t('settingsShortcuts.open')}</span>
        </li>
      </ul>
      <p className="text-xs text-mute">{t('settingsShortcuts.web_only')}</p>
    </section>
  );
}
