import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useUiFeatures } from '@/api/uiFeatures';
import { SETTINGS_GROUPS } from './settingsGroups';
import { SettingsPmoPage } from './SettingsPmoPage';
import { SETTINGS_TABS, settingsSectionVisible } from './settingsTabs';
import { changedSections } from './settingsDefaults';
import { WHERE_USED } from './settingsWhereUsed';
import { buildSettingDeepLink, deepLinkForSectionId } from './settingsDeepLink';

type T = (k: string, o?: Record<string, unknown>) => string;
type Features = ReturnType<typeof useUiFeatures>;

/**
 * Live values for the cards (variant A): what a section is set to right now, read from the settings the section already shows. Only sections whose value is a
 * short fact have one; the others show the "where used" line alone. Values are display only: the card changes nothing and opens the section to change it.
 */
function liveValues(id: string, f: Features, t: T): string[] {
  const onOff = (v: boolean | undefined) => t(v ? 'settings.val_on' : 'settings.val_off');
  const widgets = (w: Record<string, boolean> | undefined) => { const all = Object.values(w ?? {}); return t('settings.val_widgets', { on: all.filter(Boolean).length, all: all.length }); };
  switch (id) {
    case 'screens/dashboard': return [`${t('settings.val_grouping')}: ${onOff(f.dash_number_format?.grouping)}`, `${t('settings.val_arabic_digits')}: ${onOff(f.dash_number_format?.arabic_digits)}`];
    case 'screens/field-mode': return [onOff(f.field_pwa?.enabled)];
    case 'screens/map': return [onOff(f.map?.enabled)];
    case 'screens/data-hub': return [widgets(f.data_hub?.widgets as Record<string, boolean> | undefined)];
    case 'screens/finance-hub': return [widgets(f.finance_hub?.widgets as Record<string, boolean> | undefined)];
    case 'screens/interface': return [`${t('settings.val_new_badge')}: ${onOff(f.new_badge?.enabled)}`, `${t('settings.val_guard')}: ${onOff(f.unsaved_guard?.enabled)}`];
    default: return [];
  }
}

/** One group of the sidebar as cards, one per section, each with the line that says where it is used and, where there is one, its live value. */
export function SettingsGroupPage() {
  const { g } = useParams();
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const f = useUiFeatures();
  const changed = changedSections(f);
  const group = SETTINGS_GROUPS.find((x) => x.key === g);
  if (!group) return <p className="text-mute" data-testid="settings-group-missing">{t('settings.group_missing')}</p>;
  // P2-1: the PMO group has no tabs yet; its landing page lists the seven PMO settings areas.
  if (group.key === 'pmo') return <SettingsPmoPage />;
  const isAdmin = !!me.data?.is_system_admin;
  return (
    <div className="space-y-5" data-testid={`settings-group-page-${group.key}`}>
      <h2 className="text-xl font-bold">{t(`settings.group_${group.key}`)}</h2>
      {group.tabs.map((k) => {
        const tab = SETTINGS_TABS.find((x) => x.key === k);
        if (!tab) return null;
        const items = tab.sections.length ? tab.sections.filter((s) => settingsSectionVisible(s, me.data)).map((s) => ({ id: `${k}/${s.key}`, to: deepLinkForSectionId(`${k}/${s.key}`), label: t(`settings.section_${k}_${s.key}`) })) : [{ id: k, to: buildSettingDeepLink(k, null), label: t(`settings.tab_${k}`) }];
        return (
          <section key={k} className="space-y-2" aria-labelledby={`sg-${k}`}>
            <h3 id={`sg-${k}`} className="font-bold"><Link className="hover:underline" to={buildSettingDeepLink(k, null)}>{t(`settings.tab_${k}`)}</Link></h3>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((it) => {
                const w = WHERE_USED[it.id];
                const vals = liveValues(it.id, f, t as unknown as T);
                return (
                  <Link key={it.id} to={it.to} className="card sui-card-link block space-y-1 p-3 hover:bg-hover" data-testid={`settings-card-${it.id.replace('/', '-')}`}>
                    <span className="flex items-center justify-between gap-2 text-sm font-bold">{it.label}{changed.has(it.id) && <span data-testid={`settings-card-changed-${it.id.replace('/', '-')}`} className="chip bg-waitBg px-1.5 py-0 text-[10px] text-waitInk">{t('sui.changed')}</span>}</span>
                    {vals.length > 0 && <span className="flex flex-wrap gap-1" data-testid={`settings-card-values-${it.id.replace('/', '-')}`}>{vals.map((v) => <span key={v} className="rounded-full bg-accentSoft px-2 py-0.5 text-xs font-semibold text-accentText">{v}</span>)}</span>}
                    {w && <span className="line-clamp-2 block text-xs text-mute">{i18n.language === 'ar' ? w.ar : w.en}</span>}
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
