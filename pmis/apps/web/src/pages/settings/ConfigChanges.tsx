import { GitCompare } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingChanges } from '@/api/logs';
import { QueryFallback } from '@/components/States';
import { diffConfig } from '@/lib/configDiff';
import { fmtDateTime } from '@/lib/time';
import { PlainInput } from '@/components/fieldTypeLibrary';

const SIGN = { added: '+', removed: '-', changed: '~' } as const;
const TONE = { added: 'text-okText', removed: 'text-dangerText', changed: 'text-warnText' } as const;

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
        <PlainInput type="text" code="cc-key" value={key} onChange={(nv) => setKey(nv)} extra={{ id: "cc-key", dir: "ltr", className: "input mt-1 w-full max-w-sm", testid: "cc-key", placeholder: "ops.limits" }} />
      </div>
      {q.isLoading || q.isError ? <QueryFallback queries={[q]} testid="configchanges-loading" /> : q.items.length === 0 ? <p className="text-sm text-mute" data-testid="cc-empty">{t('configChanges.empty')}</p> : (
        <ul className="space-y-3" data-testid="cc-list">
          {q.items.map((r) => {
            const lines = diffConfig(r.before, r.after);
            return (
              <li key={r.id} className="rounded-md border border-line p-3 text-sm" data-testid={`cc-row-${r.id}`}>
                <p className="flex flex-wrap items-center gap-2"><span className="chip bg-card2 font-mono text-xs" dir="ltr">{r.entity_id ?? '-'}</span><span className="text-xs text-mute">{r.action}</span></p>
                <p className="mt-1 text-xs text-mute">{t('configChanges.by', { name: r.actor?.display_name ?? t('configChanges.system'), when: fmtDateTime(r.at, lang) })}</p>
                {r.reason && <p className="mt-1" data-testid={`cc-reason-${r.id}`}>{t('configChanges.reason')}: {r.reason}</p>}
                {lines.length === 0 ? <p className="mt-2 text-xs text-mute">{t('configChanges.no_values')}</p> : (
                  <ul className="mt-2 space-y-1 font-mono text-xs" dir="ltr" data-testid={`cc-diff-${r.id}`}>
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
      {q.hasNextPage && <button type="button" className="btn" data-testid="cc-more" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t('configChanges.more')}</button>}
    </section>
  );
}
