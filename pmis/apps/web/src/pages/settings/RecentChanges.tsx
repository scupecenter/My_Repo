import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecentChanges } from '@/api/settingsChanges';
import { QueryFallback } from '@/components/States';
import { SettingChangeRow } from '@/components/SettingChangeRow';
import { fmtDateTime } from '@/lib/time';

/**
 * C2-6: the 'recent changes' list of the settings home page — the last 7 days, excluding my
 * changes, filtered on the server (GET /settings/changes). It reads the audit rows the settings
 * saves already write; nothing is changed here. The whole list is hidden from anyone without the
 * audit read right, and a change to a setting the caller may not see is never sent.
 */
export function RecentChanges() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const [days, setDays] = useState(7);
  const [excludeMine, setExcludeMine] = useState(true);
  const [section, setSection] = useState('');
  const q = useRecentChanges({ days, excludeMine, section: section.trim() || undefined });
  return (
    <section className="card mb-3 space-y-3 p-4" data-testid="recent-changes">
      <div>
        <h2 className="font-bold">{t('recentChanges.title')}</h2>
        <p className="text-sm text-mute">{t('recentChanges.note')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm font-semibold">{t('recentChanges.days')}
          <select className="input mt-1 w-auto" data-testid="rc-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 14, 30].map((d) => <option key={d} value={d}>{t('recentChanges.days_n', { count: d })}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="rc-exclude-mine" checked={excludeMine} onChange={(e) => setExcludeMine(e.target.checked)} />
          {t('recentChanges.exclude_mine')}
        </label>
        <label className="block text-sm font-semibold">{t('recentChanges.section')}
          <input dir="ltr" className="input mt-1 w-full max-w-sm" data-testid="rc-section" placeholder="ops" value={section} onChange={(e) => setSection(e.target.value)} />
        </label>
      </div>
      {q.isLoading || q.isError || !q.data ? <QueryFallback queries={[q]} testid="recent-changes-loading" /> : q.data.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="rc-empty">{t('recentChanges.empty')}</p>
      ) : (
        <ul className="space-y-3" data-testid="rc-list">
          {q.data.items.map((r) => (
            <SettingChangeRow key={r.id} id={r.id} settingKey={r.setting} action={r.action}
              byLabel={t('recentChanges.by', { name: r.actor?.display_name ?? t('recentChanges.system'), when: fmtDateTime(r.at, lang) })}
              reason={r.reason} before={r.before} after={r.after}
              reasonLabel={t('recentChanges.reason')} testidPrefix="rc" />
          ))}
        </ul>
      )}
    </section>
  );
}
