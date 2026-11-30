import { useTranslation } from 'react-i18next';
import { useEffectiveAccess } from '@/api/admin';
import { useRegions } from '@/api/sites';
import { DataTable } from '@/components/DataTable';

/** N-040: what this person can open today, as one read-only table (module, rights, regions). Nothing here changes access. */
export function EffectiveAccessCard({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const q = useEffectiveAccess(userId);
  const regions = useRegions();
  const ar = i18n.language === 'ar';
  if (q.isError) return <section className="card p-4" data-testid="effective-access"><p role="alert">{t('errors.generic')}</p></section>;
  if (!q.data) return <section className="card p-4" data-testid="effective-access"><p>{t('common.loading')}</p></section>;
  const rn = (id: number) => { const r = regions.data?.find((x) => x.id === id); return (ar && r?.name_ar) || r?.name_en || String(id); };
  const byModule = new Map<string, { actions: string[]; regions: Set<string> }>();
  for (const g of q.data.effective.grants) {
    const m = byModule.get(g.module_key) ?? { actions: [], regions: new Set<string>() };
    m.actions.push(g.action);
    m.regions.add(g.region_ids === 'all' ? t('common.all') : g.region_ids.map(rn).join(', '));
    byModule.set(g.module_key, m);
  }
  const rows = [...byModule.entries()].sort(([a], [b]) => a.localeCompare(b));
  return (
    <section className="card p-4 md:col-span-2" data-testid="effective-access">
      <h2 className="mb-1 font-bold">{t('effAccess.title')}</h2>
      <p className="mb-2 text-sm text-mute">{t('effAccess.hint')}</p>
      {rows.length === 0 ? <p className="text-sm text-mute" data-testid="effective-access-empty">{t('effAccess.none')}</p> : (
        <DataTable
          headRowClass="text-start text-mute"
          thClass="text-start"
          tdClass=""
          rows={rows}
          rowKey={([k]) => k}
          rowTestId={([k]) => `effective-row-${k}`}
          cols={[
            { id: 'module', head: t('effAccess.module'), td: 'mono', cell: ([k]) => (k === '*' ? t('effAccess.everything') : k) },
            { id: 'rights', head: t('effAccess.rights'), cell: ([, m]) => m.actions.join(', ') },
            { id: 'regions', head: t('effAccess.regions'), cell: ([, m]) => [...m.regions].join(' / ') },
          ]}
        />
      )}
    </section>
  );
}
