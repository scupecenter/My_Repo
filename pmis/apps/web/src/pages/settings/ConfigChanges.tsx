import { GitCompare } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingChanges } from '@/api/logs';
import { QueryFallback } from '@/components/States';
import { SettingChangeRow } from '@/components/SettingChangeRow';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings > Data > Configuration changes (N-095, config diff). A read-only list of the changes made to the settings (from the audit log: who, when, why) with the difference
 * between the value before and after, one line per changed field. It reads what the audit log already holds; nothing is changed. Readers follow the audit log rules.
 */
export function ConfigChanges() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const [key, setKey] = useState('');
  const q = useSettingChanges(key);
  return (
    <section className="card space-y-4 p-4" data-testid="page-config-changes">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><GitCompare size={16} aria-hidden />{t('configChanges.title')}</h2>
        <p className="text-sm text-mute">{t('configChanges.note')}</p>
      </div>
      <div>
        <label className="block text-sm font-semibold" htmlFor="cc-key">{t('configChanges.filter')}</label>
        <input id="cc-key" dir="ltr" className="input mt-1 w-full max-w-sm" data-testid="cc-key" placeholder="ops.limits" value={key} onChange={(e) => setKey(e.target.value)} />
      </div>
      {q.isLoading || q.isError ? <QueryFallback queries={[q]} testid="configchanges-loading" /> : q.items.length === 0 ? <p className="text-sm text-mute" data-testid="cc-empty">{t('configChanges.empty')}</p> : (
        <ul className="space-y-3" data-testid="cc-list">
          {q.items.map((r) => (
            <SettingChangeRow key={r.id} id={r.id} settingKey={r.entity_id ?? '-'} action={r.action}
              byLabel={t('configChanges.by', { name: r.actor?.display_name ?? t('configChanges.system'), when: fmtDateTime(r.at, lang) })}
              reason={r.reason} before={r.before} after={r.after}
              reasonLabel={t('configChanges.reason')} noValuesLabel={t('configChanges.no_values')} testidPrefix="cc" />
          ))}
        </ul>
      )}
      {q.hasNextPage && <button type="button" className="btn" data-testid="cc-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('configChanges.more')}</button>}
    </section>
  );
}
