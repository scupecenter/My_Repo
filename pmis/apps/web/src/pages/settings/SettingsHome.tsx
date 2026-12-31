import { Star } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useSettingChanges } from '@/api/logs';
import { useSettingsStars } from '@/lib/settingsStars';
import { fmtDateTime } from '@/lib/time';
import { SETTINGS_GOALS, SETTINGS_GROUPS } from './settingsGroups';
import { settingsTabPages, useSecurityVisible, useSettingsMode, visibleSettingsTabs } from './settingsVisibility';
import { SETTINGS_TABS } from './settingsTabs';
import { SettingsSearch } from './SettingsSearch';
import { buildSettingDeepLink, deepLinkForSectionId } from './settingsDeepLink';

const WEEK_MS = 7 * 86_400_000;

/** The label and link of a section id: `sla/rules` is a section, `access` a tab without sections. Returns null for an id the person cannot open. */
export function sectionInfo(id: string, isAdmin: boolean): { tab: string; section: string | null; to: string } | null {
  const [tab, section] = id.split('/');
  const def = SETTINGS_TABS.find((x) => x.key === tab);
  if (!def) return null;
  if (!section) return def.sections.length ? null : { tab, section: null, to: buildSettingDeepLink(tab, null) };
  const s = def.sections.find((x) => x.key === section);
  if (!s || (s.adminOnly && !isAdmin)) return null;
  return { tab, section, to: buildSettingDeepLink(tab, section) };
}

/**
 * The Settings start page (variant B, command home): a large search, the four functional hubs (Core, Experience, Administration, PMO) each listing its tabs with the number of pages it holds,
 * "What do you want to change?" (variant C, goals in plain words, each with the sections that serve it), the sections this person starred, what others changed in the last 7 days, and the latest changes. Changes come from the existing change log; the
 * two lists stay hidden for a person who may not read it. Nothing here is a setting, so nothing here needs a save.
 */
export function SettingsHome() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const me = useMe(true);
  const isAdmin = !!me.data?.is_system_admin;
  const secVisible = useSecurityVisible();
  const { mode } = useSettingsMode();
  const visible = visibleSettingsTabs(mode, secVisible);
  const [stars] = useSettingsStars();
  const [now] = useState(() => Date.now());
  const log = useSettingChanges('');
  const name = (tab: string, section: string | null) => (section ? `${t(`settings.tab_${tab}`)} > ${t(`settings.section_${tab}_${section}`)}` : t(`settings.tab_${tab}`));
  const mineId = me.data?.user.id;
  const rows = log.isError ? [] : log.items;
  const attention = rows.filter((r) => now - Date.parse(r.at) < WEEK_MS && (r.actor as { id?: string } | null | undefined)?.id !== mineId).slice(0, 5);
  const recent = rows.slice(0, 8);
  return (
    <div className="space-y-6" data-testid="settings-home">
      <div className="max-w-2xl [&_input]:py-3 [&_input]:text-base"><SettingsSearch /></div>
      {/* DOM-16: activation centre first, module settings beside it. */}
      <section className="grid gap-3 sm:grid-cols-2" data-testid="settings-first-cards">
        <div className="card sui-card-link space-y-1 p-3" data-testid="settings-activation-centre-card">
          <h2 className="font-bold"><Link className="hover:underline" to="/admin/settings/activation-centre" data-testid="settings-activation-centre-link">{t('settings.activation_centre')}</Link></h2>
          <p className="text-xs text-mute">{t('settings.activation_centre_note')}</p>
        </div>
        <div className="card sui-card-link space-y-1 p-3" data-testid="settings-module-settings-card">
          <h2 className="font-bold"><Link className="hover:underline" to="/admin/settings/module-settings" data-testid="settings-module-settings-link">{t('settings.module_settings')}</Link></h2>
          <p className="text-xs text-mute">{t('settings.module_settings_note')}</p>
        </div>
      </section>
      <section aria-labelledby="sh-hubs" data-testid="settings-hubs">
        <h2 id="sh-hubs" className="mb-2 font-bold">{t('settings.hubs_title')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SETTINGS_GROUPS.map((g) => {
            const tabs = g.tabs.map((k) => visible.find((x) => x.key === k)).filter((x): x is (typeof visible)[number] => !!x);
            if (tabs.length === 0) return null;
            const pages = tabs.reduce((n, tab) => n + settingsTabPages(tab, isAdmin), 0);
            return (
              <div key={g.key} className="card sui-card-link space-y-1 p-3" data-testid={`settings-hub-${g.key}`}>
                <h3 className="text-sm font-bold"><Link className="hover:underline" to={`/admin/settings/group/${g.key}`} data-testid={`settings-hub-link-${g.key}`}>{t(`settings.group_${g.key}`)}</Link></h3>
                <p className="text-xs text-mute" data-testid={`settings-hub-count-${g.key}`}>{t('settings.hub_count', { tabs: tabs.length, pages })}</p>
                <ul className="space-y-0.5 text-sm">
                  {tabs.map((tab) => (
                    <li key={tab.key}><Link className="text-accentText hover:underline" to={buildSettingDeepLink(tab.key, null)} data-testid={`settings-hub-tab-${tab.key}`}>{t(`settings.tab_${tab.key}`)}</Link> <span className="text-xs tabular-nums text-mute" data-testid={`settings-hub-tab-count-${tab.key}`}>{settingsTabPages(tab, isAdmin)}</span></li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>
      <section aria-labelledby="sh-goals" data-testid="settings-goals">
        <h2 id="sh-goals" className="mb-2 font-bold">{t('settings.goals_title')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SETTINGS_GOALS.map((g) => {
            const targets = g.targets.map((id) => ({ id, info: sectionInfo(id, isAdmin) })).filter((x) => x.info);
            if (targets.length === 0) return null;
            return (
              <div key={g.key} className="card sui-card-link space-y-1 p-3" data-testid={`settings-goal-${g.key}`}>
                <h3 className="text-sm font-bold">{t(`settings.goals_${g.key}`)}</h3>
                <ul className="space-y-0.5 text-sm">
                  {targets.map(({ id, info }) => <li key={id}><Link className="text-accentText hover:underline" to={info!.to} data-testid={`settings-goal-link-${id.replace('/', '-')}`}>{name(info!.tab, info!.section)}</Link></li>)}
                </ul>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-mute">{t('settings.goals_note')} <Link className="underline" to="/admin/settings/all" data-testid="settings-goals-all">{t('settings.tab_all')}</Link></p>
      </section>
      <section aria-labelledby="sh-stars" data-testid="settings-stars">
        <h2 id="sh-stars" className="mb-2 flex items-center gap-1 font-bold"><Star size={14} aria-hidden />{t('settings.stars_title')}</h2>
        {stars.length === 0 ? <p className="text-sm text-mute" data-testid="settings-stars-empty">{t('settings.stars_empty')}</p> : (
          <ul className="flex flex-wrap gap-2">
            {stars.map((id) => {
              const info = sectionInfo(id, isAdmin);
              if (!info) return null;
              return <li key={id}><Link className="btn px-2 py-1 text-xs" to={info.to} data-testid={`settings-star-link-${id.replace('/', '-')}`}>{name(info.tab, info.section)}</Link></li>;
            })}
          </ul>
        )}
      </section>
      {!log.isError && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-labelledby="sh-att" data-testid="settings-attention">
            <h2 id="sh-att" className="mb-2 font-bold">{t('settings.attention_title')}</h2>
            {attention.length === 0 ? <p className="text-sm text-mute" data-testid="settings-attention-empty">{t('settings.attention_none')}</p> : <ChangeList rows={attention} lang={lang} />}
          </section>
          <section aria-labelledby="sh-rec" data-testid="settings-recent">
            <h2 id="sh-rec" className="mb-2 font-bold">{t('settings.recent_title')}</h2>
            {recent.length === 0 ? <p className="text-sm text-mute" data-testid="settings-recent-empty">{t('settings.recent_none')}</p> : <ChangeList rows={recent} lang={lang} />}
            <p className="mt-2 text-xs"><Link className="text-accentText underline" to={deepLinkForSectionId('data/changes')}>{t('settings.recent_all')}</Link></p>
          </section>
        </div>
      )}
    </div>
  );
}

function ChangeList({ rows, lang }: { rows: { id: string | number; entity_id?: string | null; at: string; reason?: string | null; actor?: { display_name?: string } | null }[]; lang: 'ar' | 'en' }) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-1.5 text-sm">
      {rows.map((r) => (
        <li key={r.id} className="rounded-md border border-line p-2" data-testid={`settings-change-${r.id}`}>
          <span className="chip bg-card2 font-mono text-xs" dir="ltr">{r.entity_id ?? '-'}</span>
          <p className="text-xs text-mute">{t('configChanges.by', { name: r.actor?.display_name ?? t('configChanges.system'), when: fmtDateTime(r.at, lang) })}</p>
          {r.reason && <p className="text-xs">{r.reason}</p>}
        </li>
      ))}
    </ul>
  );
}
