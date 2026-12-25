import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useOmFaultCreate, useOmFaultTransition, useOmFaults } from '@/api/omOperations';
import { useOmMetrics, useOmMetricsSnapshot } from '@/api/omMetrics';
import {
  useOmCostLineClose, useOmCostLineCreate, useOmCostSummary, useOmFacCreate, useOmFacIssue,
  useOmRetentionDecide, useOmRetentionRequest, useOmWarrantyRoute,
} from '@/api/omFac';
import {
  useOmMobileAck, useOmMobileDelta, useOmReadinessCreate, useOmReadinessDecide,
  useOmShareCreate, useOmShares, useOmSiteHub, useOmWorkspaceSwitch, useOmWorkspaces,
} from '@/api/omWorkspace';

/**
 * O&M workspace (999741-999744, PR5-PR8): Workspace Switcher over the
 * member's projects, Site Hub faults, metrics, FAC/cost summary, sharing and
 * readiness. Every number is a live reading from the database doors; the
 * switcher remembers a default and never widens scope.
 */
export function OmWorkspace() {
  const workspaces = useOmWorkspaces();
  const switchWorkspace = useOmWorkspaceSwitch();
  const [siteId, setSiteId] = useState('');
  const projectId = useMemo(
    () => workspaces.data?.items.find((w) => w.is_default)?.project_id
      ?? workspaces.data?.items[0]?.project_id ?? null,
    [workspaces.data]);
  const faults = useOmFaults(projectId);
  const createFault = useOmFaultCreate();
  const transitionFault = useOmFaultTransition();
  const period = useMemo(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);
    return { from: from.toISOString(), to: to.toISOString() };
  }, []);
  const metrics = useOmMetrics(projectId, period.from, period.to);
  const snapshot = useOmMetricsSnapshot();
  const costSummary = useOmCostSummary(projectId);
  const facCreate = useOmFacCreate();
  const facIssue = useOmFacIssue();
  const retentionRequest = useOmRetentionRequest();
  const retentionDecide = useOmRetentionDecide();
  const warrantyRoute = useOmWarrantyRoute();
  const costLineCreate = useOmCostLineCreate();
  const costLineClose = useOmCostLineClose();
  const siteHub = useOmSiteHub(projectId, siteId || null);
  const mobileDelta = useOmMobileDelta(projectId, 'web');
  const mobileAck = useOmMobileAck();
  const shares = useOmShares(projectId);
  const shareCreate = useOmShareCreate();
  const readinessCreate = useOmReadinessCreate();
  const readinessDecide = useOmReadinessDecide();
  void facCreate; void facIssue; void retentionRequest; void retentionDecide;
  void warrantyRoute; void costLineCreate; void costLineClose;
  void shareCreate; void readinessCreate; void readinessDecide;

  if (workspaces.isLoading) return <LoadingSkeleton testid="om-workspace-loading" />;
  if (workspaces.isError) {
    return <ErrorState onRetry={() => void workspaces.refetch()} testid="om-workspace-error" />;
  }
  const items = workspaces.data?.items ?? [];
  return (
    <div>
      <PageHeader title="O&M workspace" />
      {items.length === 0 ? (
        <EmptyState title="No project workspace" testid="om-workspace-empty" />
      ) : (
        <section aria-label="Workspace switcher">
          {items.map((w) => (
            <button
              key={w.project_id} type="button"
              aria-pressed={w.project_id === projectId}
              onClick={() => switchWorkspace.mutate(w.project_id)}>
              {w.code} — {w.name_en} ({w.open_faults} open faults)
            </button>
          ))}
        </section>
      )}
      <section aria-label="Site Hub">
        <label>
          Site ID
          <input value={siteId} onChange={(e) => setSiteId(e.target.value)} />
        </label>
        {siteHub.data ? (
          <p>{siteHub.data.site_code}: {siteHub.data.open_faults.length} open faults,
            QR {siteHub.data.qr_label ? siteHub.data.qr_label.status : 'none'}</p>
        ) : null}
      </section>
      <section aria-label="Faults">
        {(faults.data?.items ?? []).map((f) => (
          <article key={f.id}>
            <h3>{f.kind} · {f.domain} · {f.title}</h3>
            <p>{f.status}{f.sla_restore_breached ? ' · SLA breached' : ''}</p>
            <button type="button" onClick={() => transitionFault.mutate({ id: f.id, action: 'assign' })}>
              Assign to me
            </button>
          </article>
        ))}
        <button
          type="button"
          disabled={!projectId}
          onClick={() => projectId && createFault.mutate({
            project_id: projectId, kind: 'CM', domain: 'site_hub', title: 'New fault',
          })}>
          Report fault
        </button>
      </section>
      <section aria-label="Metrics">
        <p>Uptime {metrics.data?.uptime_pct ?? '—'}% · MTTR {metrics.data?.mttr_hours ?? '—'}h ·
          MTBF {metrics.data?.mtbf_hours ?? '—'}h · SLA {metrics.data?.sla_compliance_pct ?? '—'}%</p>
        <button
          type="button" disabled={!projectId}
          onClick={() => projectId && snapshot.mutate({
            project_id: projectId, period_from: period.from, period_to: period.to,
          })}>
          Store snapshot
        </button>
      </section>
      <section aria-label="Costs and sharing">
        <p>CAPEX {costSummary.data?.capex_total ?? '—'} · OPEX {costSummary.data?.opex_total ?? '—'} ·
          open variance {costSummary.data?.open_variance_value ?? '—'} ·
          retention released {costSummary.data?.retention_released ?? '—'}</p>
        <p>{shares.data?.items.length ?? 0} active shares ·
          {mobileDelta.data?.events.length ?? 0} mobile delta events</p>
        <button
          type="button" disabled={!projectId}
          onClick={() => projectId && mobileAck.mutate({
            project_id: projectId, device_ref: 'web', acked_until: new Date().toISOString(),
          })}>
          Acknowledge sync
        </button>
      </section>
    </div>
  );
}
