import { useMemo, useState } from 'react';
import {
  downloadOmAuditPack, useOmAuditPackCreate, useOmAuditPackRevoke,
  useOmMetrics, useOmMetricsSnapshot,
  type OmAuditPackRow, type OmTcoSummary,
} from '@/api/omMetrics';

/** O&M KPI panel (999725/999748/999753): live metrics from the one
 * om.metrics key (OFF by default), snapshot, telemetry display, actual
 * TCO by currency/period, audit pack create (system data only)/revoke. */
export function OmMetricsPanel({ tco, packs }: { tco?: OmTcoSummary; packs: OmAuditPackRow[] }) {
  const [projectId, setProjectId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [audience, setAudience] = useState<'internal' | 'customer' | 'regulator'>('internal');
  const period = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);
    return { from: from.toISOString(), to: to.toISOString() };
  }, []);
  const metrics = useOmMetrics(projectId || null, period.from, period.to);
  const snapshot = useOmMetricsSnapshot();
  const packCreate = useOmAuditPackCreate();
  const packRevoke = useOmAuditPackRevoke();
  const report = metrics.data;
  const region = Number(regionId);
  return (
    <section aria-label="O&M metrics">
      <label>
        Project ID
        <input value={projectId} onChange={(e) => setProjectId(e.target.value)} />
      </label>
      <label>
        Region ID
        <input value={regionId} inputMode="numeric"
          onChange={(e) => setRegionId(e.target.value)} />
      </label>
      <label>
        Audit audience
        <select value={audience}
          onChange={(e) => setAudience(e.target.value as typeof audience)}>
          <option value="internal">Internal</option>
          <option value="customer">Customer</option>
          <option value="regulator">Regulator</option>
        </select>
      </label>
      <p>Uptime {report?.uptime_pct ?? '—'}% · MTTR {report?.mttr_hours ?? '—'}h ·
        MTBF {report?.mtbf_hours ?? '—'}h · SLA {report?.sla_compliance_pct ?? '—'}%</p>
      {tco && (
        <>
          <p>TCO {tco.tco_total ?? '—'} {tco.currency} for {tco.period.from} to {tco.period.to}
            {' '}({tco.period.days} days) · lease {tco.components.lease ?? '—'} ·
            fuel {tco.components.fuel ?? '—'} · energy {tco.components.energy ?? '—'}
            {tco.tco_complete ? '' : ' · incomplete'}</p>
          {!!tco.missing.length && <p>Missing: {tco.missing.join('; ')}</p>}
          <p>Telemetry: {tco.telemetry.readings} readings · mapped {tco.telemetry.mapped_pct ?? '—'}% ·
            unmapped {tco.telemetry.unmapped} · latest {tco.telemetry.latest_at ?? '—'}</p>
          <ul>
            {tco.telemetry.by_metric.map((m) => (
              <li key={m.metric_code}>{m.metric_code}: {m.readings} readings,
                avg {m.avg_value ?? '—'} {m.unit}, latest {m.latest_at ?? '—'}</li>
            ))}
          </ul>
        </>
      )}
      <button type="button" disabled={!projectId}
        onClick={() => snapshot.mutate({ project_id: projectId, period_from: period.from, period_to: period.to })}>
        Store snapshot
      </button>
      <button type="button" disabled={!projectId || !Number.isInteger(region) || region <= 0}
        onClick={() => packCreate.mutate({
          region_id: region, project_id: projectId, audience,
          period_from: period.from.slice(0, 10), period_to: period.to.slice(0, 10),
        })}>
        Create audit pack (PDF/Excel from system data)
      </button>
      {packs.map((p) => (
        <p key={p.id}>{p.audience} · {p.status} · expires {p.expires_at}
          {' '}· {p.signed ? 'signed' : 'unsigned'}
          <button type="button" disabled={p.status !== 'ready'}
            onClick={() => { void downloadOmAuditPack(p.id); }}>
            Download ZIP
          </button>
          <button type="button" onClick={() => packRevoke.mutate(p.id)}>Revoke</button>
        </p>
      ))}
    </section>
  );
}
