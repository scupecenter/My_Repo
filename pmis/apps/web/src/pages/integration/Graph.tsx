import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRelationGraph } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { Table } from '@/components/Table';

/**
 * Graph (G8): registers as nodes, the catalogue links as edges. Read-only. v1 renders the adjacency map: pick a register to
 * see its ERP relations and their direction; the per-record neighborhood stays on the record pages (entity-related service).
 */
export function IntegrationGraph() {
  const { t } = useTranslation();
  const graph = useRelationGraph();
  const [node, setNode] = useState('');
  const nodes = new Map(graph.data?.nodes.map((n) => [n.id, n]));
  const label = (id: string) => { const n = nodes.get(id); return n?.kind === 'register' ? t(`register.${id}`, n.label) : n?.label ?? id; };
  const edges = (graph.data?.edges ?? []).filter((e) => !node || e.from === node || e.to === node);

  return (
    <section data-testid="integration-graph">
      <div className="mb-2 flex flex-wrap gap-2">
        <select className="input" data-testid="integration-filter-node" value={node} onChange={(e) => setNode(e.target.value)} aria-label={t('integration.filter_register')}>
          <option value="">{t('integration.all_registers')}</option>
          {(graph.data?.nodes ?? []).map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
        </select>
      </div>
      {graph.isLoading ? <LoadingSkeleton /> : graph.isError ? <ErrorState onRetry={() => void graph.refetch()} /> : !graph.data?.nodes.length ? (
        <EmptyState title={t('integration.graph_empty')} hint={t('integration.graph_empty_body')} />
      ) : (
        <Table caption={t('integration.nav_graph')} className="table" data-testid="integration-graph-table">
          <thead><tr>
            <th>{t('integration.col_from')}</th><th>{t('integration.col_to')}</th><th>{t('integration.col_field')}</th>
            <th>{t('integration.col_integrity')}</th><th>{t('integration.col_erp_relation')}</th><th>{t('integration.col_sync_direction')}</th>
          </tr></thead>
          <tbody>
            {edges.map((e, i) => (
              <tr key={`${e.from}-${e.to}-${i}`} data-testid={`graph-edge-${e.from}-${e.to}`}>
                <td>{label(e.from)}</td>
                <td>{label(e.to)}</td>
                <td>{e.field}</td>
                <td>{e.integrity_mode ? t(`integration.integrity_${e.integrity_mode}`, e.integrity_mode) : '-'}</td>
                <td>{e.relation ?? '-'}</td>
                <td>{e.direction ? t(`integration.dir_${e.direction}`) : '-'}</td>
              </tr>
            ))}
            {!edges.length && <tr><td colSpan={6} className="text-center text-mute" data-testid="graph-node-empty">{t('integration.graph_node_empty')}</td></tr>}
          </tbody>
        </Table>
      )}
    </section>
  );
}
