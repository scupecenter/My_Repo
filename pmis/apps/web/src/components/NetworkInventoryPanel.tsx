import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Inventory {
  nodes: Array<Record<string, unknown>>;
  ports: Array<Record<string, unknown>>;
  links: Array<Record<string, unknown>>;
  circuits: Array<Record<string, unknown>>;
  cells: Array<Record<string, unknown>>;
  ip_allocations: Array<Record<string, unknown>>;
  open_snags: Array<Record<string, unknown>>;
}

/** FEAT-05 Network: Inventory, Links, Cells, IP plan, Topology, impact. */
export function NetworkInventoryPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'inventory' | 'links' | 'cells' | 'ip'>('inventory');
  const [importText, setImportText] = useState('');
  const [impactNode, setImpactNode] = useState('');
  const q = useQuery({
    queryKey: ['networkInventory'], retry: false,
    queryFn: () => api.get<Inventory>('/network/inventory'),
  });
  const impact = useQuery({
    queryKey: ['networkImpact', impactNode], retry: false, enabled: !!impactNode,
    queryFn: () => api.get<{ site_ids: string[] }>(`/network/impact/node/${impactNode}`),
  });
  const importCells = useMutation({
    mutationFn: () => api.post('/network/cells/import',
      { body: { text: importText, reason: 'Planning tool cell import' } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['networkInventory'] }),
  });
  if (!q.data) return null;
  const d = q.data;
  const rows = tab === 'inventory' ? d.nodes : tab === 'links' ? d.links
    : tab === 'cells' ? d.cells : d.ip_allocations;
  return (
    <section className="card space-y-3 p-4" data-testid="feat05-network-inventory">
      <h3 className="font-semibold">{t('feat05.title')}</h3>
      <p className="text-sm text-mute">
        {t('feat05.counts', {
          nodes: d.nodes.length, links: d.links.length,
          cells: d.cells.length, snags: d.open_snags.length,
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        {(['inventory', 'links', 'cells', 'ip'] as const).map((k) => (
          <button key={k} type="button" className="btn" data-testid={`feat05-tab-${k}`}
            onClick={() => setTab(k)}>{t(`feat05.tab_${k}`)}</button>
        ))}
      </div>
      <ul className="space-y-1 text-sm">
        {rows.slice(0, 100).map((r, i) => (
          <li key={String(r.id ?? i)}>
            {Object.entries(r).filter(([, v]) => v != null).slice(0, 6)
              .map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <select className="input" value={impactNode} aria-label={t('feat05.impact')}
          onChange={(e) => setImpactNode(e.target.value)}>
          <option value="">{t('feat05.impact_pick')}</option>
          {d.nodes.map((n) => (
            <option key={String(n.id)} value={String(n.id)}>
              {String(n.node_type)} {String(n.oss_ref ?? '')}
            </option>
          ))}
        </select>
        {impact.data && (
          <span className="text-sm" data-testid="feat05-impact-sites">
            {t('feat05.impact_sites', { count: impact.data.site_ids.length })}
          </span>
        )}
      </div>
      <div className="space-y-2">
        <label className="text-sm">{t('feat05.import_help')}</label>
        <textarea className="input w-full" rows={4} value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder={'SITE-001\tLTE\t1\t0\tB3'} data-testid="feat05-import" />
        <button type="button" className="btn" onClick={() => importCells.mutate()}>
          {t('feat05.import')}
        </button>
      </div>
    </section>
  );
}
