import { GitCompare } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exportSettingsAudit, useSettingChanges, type SettingsAuditExportFilters } from '@/api/logs';
import { QueryFallback } from '@/components/States';
import { diffConfig } from '@/lib/configDiff';
import { fmtDateTime } from '@/lib/time';

const SIGN = { added: '+', removed: '-', changed: '~' } as const;
const TONE = { added: 'text-okText', removed: 'text-dangerText', changed: 'text-warnText' } as const;

/**
 * Settings > Data > Configuration changes (N-095, config diff). A read-only list of the changes made to the settings (from the audit log: who, when, why) with the difference
 * between the value before and after, one line per changed field. It reads what the audit log already holds; nothing is changed. Readers follow the audit log rules.
 *
 * C2-5: the same rows export as JSON or CSV (GET /settings/audit/export) with the full filters — actor, date, setting, section — and the page prints.
 * A small export downloads at once; a large one runs as the existing audit_export job (its progress is tracked, then it downloads); a large export
 * with a section filter is refused by the server (the shared job cannot narrow by section) and the page says to narrow the dates instead.
 * Export is for a System Admin or the `export` grant on `audit`, the same door as the Audit Log export; the file header carries the filters, the
 * row count and the retention (rows purged by retention, if any, never appear).
 */
export function ConfigChanges() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const [key, setKey] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [section, setSection] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<'downloaded' | 'async' | 'too_many' | 'failed' | null>(null);
  const q = useSettingChanges(key);
  const filters = (): SettingsAuditExportFilters => ({
    ...(actor.trim() ? { actor: actor.trim() } : {}),
    ...(from ? { from: `${from}T00:00:00Z` } : {}),
    ...(to ? { to: `${to}T23:59:59Z` } : {}),
    ...(key.trim() ? { setting: key.trim() } : {}),
    ...(section.trim() ? { section: section.trim() } : {}),
  });
  const runExport = async (format: 'json' | 'csv') => {
    setBusy(true); setNotice(null);
    try { setNotice(await exportSettingsAudit(filters(), format)); }
    catch { setNotice('failed'); }
    finally { setBusy(false); }
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-config-changes">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><GitCompare size={16} aria-hidden />{t('configChanges.title')}</h2>
        <p className="text-sm text-mute">{t('configChanges.note')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-sm font-semibold" htmlFor="cc-key">{t('configChanges.filter')}</label>
          <input id="cc-key" dir="ltr" className="input mt-1 w-full max-w-sm" data-testid="cc-key" placeholder="ops.limits" value={key} onChange={(e) => setKey(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="cc-actor">{t('configChanges.actor')}</label>
          <input id="cc-actor" dir="ltr" className="input mt-1 w-full max-w-sm" data-testid="cc-actor" placeholder={t('configChanges.actor_ph')} value={actor} onChange={(e) => setActor(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="cc-from">{t('configChanges.from')}</label>
          <input id="cc-from" type="date" className="input mt-1" data-testid="cc-from" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="cc-to">{t('configChanges.to')}</label>
          <input id="cc-to" type="date" className="input mt-1" data-testid="cc-to" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="cc-section">{t('configChanges.section')}</label>
          <input id="cc-section" dir="ltr" className="input mt-1 w-full max-w-sm" data-testid="cc-section" placeholder="ops" value={section} onChange={(e) => setSection(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" data-testid="cc-export-json" disabled={busy} onClick={() => void runExport('json')}>{t('configChanges.export_json')}</button>
        <button type="button" className="btn" data-testid="cc-export-csv" disabled={busy} onClick={() => void runExport('csv')}>{t('configChanges.export_csv')}</button>
        <button type="button" className="btn" data-testid="cc-print" onClick={() => window.print()}>{t('configChanges.print')}</button>
        {notice && <p role="status" className="text-sm text-mute" data-testid="cc-export-notice">{t(`configChanges.export_${notice}`)}</p>}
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
