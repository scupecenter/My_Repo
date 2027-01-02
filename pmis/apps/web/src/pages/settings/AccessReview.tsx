import { ClipboardList } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogue } from '@/api/admin';
import { useAccessReview } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Security > Access review (N-092, read-only part; migration 0899, contract 0.15.899). Pick a module and see every
 * active user with at least one action in it, with the actions and the System Admin flag. System Admin only. It reports, it
 * changes nothing.
 */
export function AccessReviewSettings() {
  const { t } = useTranslation();
  const catalogue = useCatalogue();
  const [mod, setMod] = useState<string | null>(null);
  const q = useAccessReview(mod);
  if (!catalogue.data) return <QueryFallback queries={[catalogue]} testid="accreview-loading" />;
  const rows = q.data?.users ?? [];
  return (
    <section className="card space-y-4 p-4" data-testid="page-access-review">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ClipboardList size={16} aria-hidden />{t('accrev.title')}</h2>
        <p className="text-sm text-mute">{t('accrev.note')}</p>
      </div>
      <div className="max-w-sm">
        <label className="block text-sm font-semibold" htmlFor="accrev-module">{t('accrev.module')}</label>
        <Select id="accrev-module" className="input mt-1 w-full" data-testid="accrev-module" value={mod ?? ''} onChange={(e) => setMod(e.target.value || null)}>
          <option value="">{t('accrev.pick_module')}</option>
          {catalogue.data.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}{m.key !== m.name_en ? ` (${m.key})` : ''}</option>)}
        </Select>
      </div>
      {mod && !q.data && <QueryFallback queries={[q]} testid="accrev-result-loading" />}
      {q.data && (
        rows.length === 0
          ? <p className="text-sm text-mute" data-testid="accrev-empty">{t('accrev.empty')}</p>
          : <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="accrev-table">
                <caption className="sr-only">{t('accrev.title')}</caption>
                <thead><tr className="border-b border-line text-start text-xs text-mute">
                  <th className="px-2 py-1 text-start font-semibold">{t('accrev.col_user')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('accrev.col_admin')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('accrev.col_actions')}</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.user?.id ?? '?'} className="border-b border-line" data-testid={`accrev-row-${r.user?.id ?? 'unknown'}`}>
                      <td className="px-2 py-1 font-semibold">{r.user?.display_name}</td>
                      <td className="px-2 py-1">{r.system_admin ? t('accrev.yes') : t('accrev.no')}</td>
                      <td className="px-2 py-1 text-mute">{(r.actions ?? []).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
      )}
    </section>
  );
}
