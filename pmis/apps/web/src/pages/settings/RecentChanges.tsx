import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecentChanges } from '@/api/settingsChanges';
import { QueryFallback } from '@/components/States';
import { diffConfig } from '@/lib/configDiff';
import { fmtDateTime } from '@/lib/time';

const SIGN = { added: '+', removed: '-', changed: '~' } as const;
const TONE = { added: 'text-okText', removed: 'text-dangerText', changed: 'text-warnText' } as const;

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
          {q.data.items.map((r) => {
            const lines = diffConfig(r.before, r.after);
            return (
              <li key={r.id} className="rounded-md border border-line p-3 text-sm" data-testid={`rc-row-${r.id}`}>
                <p className="flex flex-wrap items-center gap-2"><span className="chip bg-card2 font-mono text-xs" dir="ltr">{r.setting}</span><span className="text-xs text-mute">{r.action}</span></p>
                <p className="mt-1 text-xs text-mute">{t('recentChanges.by', { name: r.actor?.display_name ?? t('recentChanges.system'), when: fmtDateTime(r.at, lang) })}</p>
                {r.reason && <p className="mt-1">{t('recentChanges.reason')}: {r.reason}</p>}
                {lines.length > 0 && (
                  <ul className="mt-2 space-y-1 font-mono text-xs" dir="ltr">
                    {lines.map((l) => (
                      <li key={l.path} className={TONE[l.kind]} data-kind={l.kind}>{SIGN[l.kind]} {l.path}: {l.kind === 'changed' ? `${l.from} -> ${l.to}` : l.kind === 'added' ? l.to : l.from}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
