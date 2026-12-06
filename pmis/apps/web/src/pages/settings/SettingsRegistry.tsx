import { ListTree } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsRegistry } from '@/api/settingsRegistry';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';

const SHORT = 120;

/**
 * Settings > Data > Settings registry (FR-8 follow-up). A read-only list of every settings key: its description, who changed it last and when. The value is
 * shown on request and cut at 120 characters. Nothing is created or changed here; each key is edited on its own Settings screen.
 */
export function SettingsRegistry() {
  const { t, i18n } = useTranslation();
  const q = useSettingsRegistry();
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (!q.data) return <QueryFallback queries={[q]} testid="settings-registry-loading" />;
  const f = find.trim().toLowerCase();
  const items = q.data.items.filter((i) => !f || i.key.toLowerCase().includes(f) || (i.description ?? '').toLowerCase().includes(f));
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <section className="card space-y-3 p-4" data-testid="page-settings-registry">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ListTree size={16} aria-hidden />{t('sreg.title')}</h2>
        <p className="text-sm text-mute">{t('sreg.note')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input className="input w-full max-w-xs" type="search" aria-label={t('sreg.search')} placeholder={t('sreg.search')} data-testid="settings-registry-search" value={find} onChange={(e) => setFind(e.target.value)} />
        <span className="text-sm text-mute" data-testid="settings-registry-count">{t('sreg.count', { shown: items.length, total: q.data.items.length })}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line bg-card2 text-mute">{(['key', 'description', 'changed', 'by', 'value'] as const).map((c) => <th key={c} className="px-3 py-2 text-start font-semibold">{t(`sreg.col_${c}`)}</th>)}</tr></thead>
          <tbody data-testid="settings-registry-list">
            {items.map((i) => {
              const shown = open.has(i.key);
              const v = i.value.length > SHORT ? `${i.value.slice(0, SHORT)}…` : i.value;
              return (
                <tr key={i.key} className="border-b border-line align-top" data-testid={`settings-registry-${i.key}`}>
                  <td className="mono px-3 py-2" dir="ltr">{i.key}</td>
                  <td className="px-3 py-2">{i.description ?? <span className="text-mute">-</span>}</td>
                  <td className="px-3 py-2">{i.updated_at ? fmtDateTime(i.updated_at, i18n.language === 'ar' ? 'ar' : 'en') : '-'}</td>
                  <td className="px-3 py-2">{i.updated_by_name ?? '-'}</td>
                  <td className="px-3 py-2">
                    <button type="button" className="btn px-2 py-0.5 text-xs" aria-expanded={shown} data-testid={`settings-registry-toggle-${i.key}`} onClick={() => toggle(i.key)}>{t(shown ? 'sreg.hide' : 'sreg.show')}</button>
                    {shown && <code className="mono ms-2 break-all" dir="ltr" data-testid={`settings-registry-value-${i.key}`}>{v}</code>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!items.length && <p className="p-6 text-center text-mute" data-testid="settings-registry-empty">{t('sreg.empty')}</p>}
      </div>
    </section>
  );
}
