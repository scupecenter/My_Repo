import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useUiFeatures } from '@/api/uiFeatures';
import { whereUsed } from '@/lib/settingsHelp';

/** SL-12: under the section buttons of every Settings tab: what the page is for, and the screens that use it. Both are switched in Settings > Screens > Interface. */
export function SettingsSectionHelp({ tab, section }: { tab: string; section: string }) {
  const { t, i18n } = useTranslation();
  const cfg = useUiFeatures().settings_help;
  const descKey = `settingshelp.desc_${tab}_${section}`;
  const desc = cfg?.descriptions !== false && i18n.exists(descKey) ? t(descKey) : '';
  const used = cfg?.where_used !== false ? whereUsed(tab, section) : [];
  if (!desc && !used.length) return null;
  return (
    <div className="mb-3 space-y-1 text-sm" data-testid="settings-section-help">
      {desc && <p className="text-mute" data-testid="settings-section-desc">{desc}</p>}
      {used.length > 0 && (
        <p className="flex flex-wrap items-center gap-1 text-xs text-mute" data-testid="settings-where-used">
          <span>{t('settingshelp.used_on')}</span>
          {used.map((u) => <Link key={u.key} to={u.to} className="btn px-2 py-0.5 text-xs" data-testid={`settings-used-${u.key}`}>{t(`settingshelp.screen_${u.key}`)}</Link>)}
        </p>
      )}
    </div>
  );
}
