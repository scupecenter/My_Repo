import { useMemo, useState } from 'react';
import {
  useOmAuditPackCreate, useOmAuditPackRevoke, useOmMetrics, useOmMetricsSnapshot,
  type OmAuditPackRow, type OmMetricsReport, type OmTcoSummary,
} from '@/api/omMetrics';

/** O&M KPI panel (999725/999753): live metrics, snapshot, audit pack create/revoke. */
export function OmMetricsPanel({ tco, packs }: { tco?: OmTcoSummary; packs: OmAuditPackRow[] }) {
  const [projectId, setProjectId] = useState('');
  const period = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);
    return { from: from.toISOString(), to: to.toISOString() };
  }, []);
  const metrics = useOmMetrics(projectId || null, period.from, period.to);
  const snapshot = useOmMetricsSnapshot();
  const packCreate = useOmAuditPackCreate();
  const packRevoke = useOmAuditPackRevoke();
  const report: OmMetricsReport | undefined = metrics.data;
  return (
    <section aria-label="O&M metrics">
      <label>
        Project ID
        <input value={projectId} onChange={(e) => setProjectId(e.target.value)} />
      </label>
      <p>Uptime {report?.uptime_pct ?? '—'}% · MTTR {report?.mttr_hours ?? '—'}h ·
        MTBF {report?.mtbf_hours ?? '—'}h · SLA {report?.sla_compliance_pct ?? '—'}% ·
        lease monthly {tco?.lease_monthly_total ?? '—'}</p>
      <button type="button" disabled={!projectId}
        onClick={() => snapshot.mutate({ project_id: projectId, period_from: period.from, period_to: period.to })}>
        Store snapshot
      </button>
      <button type="button" disabled={!projectId}
        onClick={() => packCreate.mutate({ project_id: projectId, audience: 'internal' })}>
        Create audit pack
      </button>
      {packs.map((p) => (
        <p key={p.id}>{p.audience} · {p.status} · expires {p.expires_at}
          <button type="button" onClick={() => packRevoke.mutate(p.id)}>Revoke</button>
        </p>
      ))}
    </section>
  );
}
