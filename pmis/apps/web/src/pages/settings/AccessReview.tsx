import { ClipboardList } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogue } from '@/api/admin';
import { useAccessReview } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';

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
  type AccRow = (typeof rows)[number];
  const cols: StdCol<AccRow>[] = [
    { id: 'user', label: t('accrev.col_user'), w: 220, cell: (r) => <span className="font-semibold">{r.user?.display_name}</span>, text: (r) => r.user?.display_name ?? '' },
    { id: 'admin', label: t('accrev.col_admin'), w: 120, cell: (r) => (r.system_admin ? t('accrev.yes') : t('accrev.no')), text: (r) => (r.system_admin ? t('accrev.yes') : t('accrev.no')) },
    { id: 'actions', label: t('accrev.col_actions'), w: 420, multi: true, cell: (r) => <span className="text-mute">{(r.actions ?? []).join(', ')}</span>, text: (r) => (r.actions ?? []).join(', ') },
  ];
  return (
    <section className="card space-y-4 p-4" data-testid="page-access-review">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ClipboardList size={16} aria-hidden />{t('accrev.title')}</h2>
        <p className="text-sm text-mute">{t('accrev.note')}</p>
      </div>
      <div className="max-w-sm">
        <label className="block text-sm font-semibold" htmlFor="accrev-module">{t('accrev.module')}</label>
        <select id="accrev-module" className="input mt-1 w-full" data-testid="accrev-module" value={mod ?? ''} onChange={(e) => setMod(e.target.value || null)}>
          <option value="">{t('accrev.pick_module')}</option>
          {catalogue.data.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}{m.key !== m.name_en ? ` (${m.key})` : ''}</option>)}
        </select>
      </div>
      {mod && !q.data && <QueryFallback queries={[q]} testid="accrev-result-loading" />}
      {q.data && (
        rows.length === 0
          ? <p className="text-sm text-mute" data-testid="accrev-empty">{t('accrev.empty')}</p>
          : <StandardTable screen="access-review" testid="accrev-table" noun="items" cols={cols} rows={rows}
              rowId={(r) => r.user?.id ?? 'unknown'} rowTestId={(r) => `accrev-row-${r.user?.id ?? 'unknown'}`} export={false} />
      )}
    </section>
  );
}
