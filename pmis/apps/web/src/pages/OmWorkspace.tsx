import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useOmBoard, useOmFault, useOmTransition as useOmTicketTransition, type OmBoard, type OmTicket } from '@/api/omOperations';
import { useOmMetrics, useOmMetricsSnapshot, type OmMetricsReport } from '@/api/omMetrics';
import {
  useOmCostLineClose, useOmCostLineCreate, useOmCostSummary, useOmFacCreate, useOmFacIssue,
  useOmRetentionDecide, useOmRetentionRequest, useOmWarrantyRoute,
} from '@/api/omFac';
import {
  useOmCheckin, useOmEscalate, useOmLifecycleTransition, useOmMobileAck, useOmMobileDelta,
  useOmReadinessCreate, useOmReadinessDecide, useOmShareCreate, useOmShares, useOmSiteHub,
  useOmWorkspace, useOmWorkspaceSwitch, useOmWorkspaces,
  OM_STAGES,
  type OmCheckinInput, type OmEscalateInput, type OmFault, type OmReadinessGate, type OmStage,
  type OmWorkspaceProject, type OmWorkspaceView,
} from '@/api/omWorkspace';

/**
 * O&M workspace (999741-999744, PR5-PR8): Workspace Switcher over the
 * member's projects, Site Hub faults, metrics, FAC/cost summary, sharing and
 * readiness. Every number is a live reading from the database doors; the
 * switcher remembers a default and never widens scope.
 */
export function OmWorkspace() {
  const workspaces = useOmWorkspaces();
  const view = useOmWorkspace();
  const switchWorkspace = useOmWorkspaceSwitch();
  const [siteId, setSiteId] = useState('');
  const [stage, setStage] = useState<OmStage>('READINESS');
  // Readiness/Hypercare (one gate door): the checklist the person confirms,
  // and the gate this screen created/decided (the Site Hub read shows the
  // same gate's status, so both views agree).
  const [gate, setGate] = useState<OmReadinessGate | null>(null);
  const [checks, setChecks] = useState([
    { key: 'power', label: 'Power ready', passed: false },
    { key: 'fiber', label: 'Optical Fiber ready', passed: false },
    { key: 'spares', label: 'Spares and custody ready', passed: false },
  ]);
  const projectId = useMemo(
    () => workspaces.data?.items.find((w: OmWorkspaceProject) => w.is_default)?.project_id
      ?? workspaces.data?.items[0]?.project_id ?? null,
    [workspaces.data]);
  const board = useOmBoard();
  const createFault = useOmFault();
  const transitionTicket = useOmTicketTransition();
  const checkin = useOmCheckin();
  const escalate = useOmEscalate();
  const transition = useOmLifecycleTransition();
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
  void shareCreate;

  if (workspaces.isLoading) return <LoadingSkeleton testid="om-workspace-loading" />;
  if (workspaces.isError) {
    return <ErrorState onRetry={() => void workspaces.refetch()} testid="om-workspace-error" />;
  }
  const items: OmWorkspaceProject[] = workspaces.data?.items ?? [];
  const viewData: OmWorkspaceView | undefined = view.data;
  const boardData: OmBoard | undefined = board.data;
  const tickets: OmTicket[] = boardData?.tickets ?? [];
  const metricsData: OmMetricsReport | undefined = metrics.data;
  const hubFaults: OmFault[] = siteHub.data?.open_faults ?? [];
  const checkinInput: OmCheckinInput = { site_id: siteId, source: 'web' };
  const escalateInput: OmEscalateInput = { site_id: siteId, direction: 'out', reason: 'O&M workspace escalation' };
  const transitionInput = { siteId, body: { to_stage: stage, reason: 'O&M workspace transition' } };
  return (
    <div>
      <PageHeader title="O&M workspace" />
      {viewData ? <p>{viewData.enabled ? 'Enabled' : 'Off'} · default {viewData.role_default_workspace}</p> : null}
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
          <p>{siteHub.data.site_code}: {hubFaults.length} open faults,
            QR {siteHub.data.qr_label ? siteHub.data.qr_label.status : 'none'}</p>
        ) : null}
        <label>
          Stage
          <select value={stage} onChange={(e) => setStage(e.target.value as OmStage)}>
            {OM_STAGES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <button type="button" disabled={!siteId} onClick={() => checkin.mutate(checkinInput)}>Check in</button>
        <button type="button" disabled={!siteId} onClick={() => escalate.mutate(escalateInput)}>Escalate</button>
        <button type="button" disabled={!siteId} onClick={() => transition.mutate(transitionInput)}>Move stage</button>
      </section>
      <section aria-label="Readiness and Hypercare">
        <h2>Operational Readiness / Go-No-Go / Hypercare</h2>
        {siteHub.data?.readiness ? (
          <p data-testid="om-readiness-current">
            Current gate: {siteHub.data.readiness.status}
            {siteHub.data.readiness.hypercare_until ? ` · hypercare until ${siteHub.data.readiness.hypercare_until}` : ''}
          </p>
        ) : <p>No readiness gate for this site yet.</p>}
        {checks.map((c, i) => (
          <label key={c.key}>
            <input type="checkbox" checked={c.passed}
              onChange={(e) => setChecks(checks.map((x, j) => (j === i ? { ...x, passed: e.target.checked } : x)))} />
            {c.label}
          </label>
        ))}
        <button type="button" disabled={!projectId || readinessCreate.isPending}
          onClick={() => projectId && readinessCreate.mutate(
            { project_id: projectId, site_id: siteId || null, gate_kind: 'operational_readiness', checklist: checks },
            { onSuccess: (g) => setGate(g) })}>
          Create readiness gate
        </button>
        {gate && (
          <div data-testid="om-readiness-gate">
            <p>Gate {gate.gate_kind}: {gate.status}
              {gate.hypercare_until ? ` · hypercare until ${gate.hypercare_until}` : ''}</p>
            {gate.status === 'draft' && (<>
              <button type="button" disabled={readinessDecide.isPending}
                onClick={() => readinessDecide.mutate({ id: gate.id, action: 'go' }, { onSuccess: (g) => setGate(g) })}>GO</button>
              <button type="button" disabled={readinessDecide.isPending}
                onClick={() => readinessDecide.mutate({ id: gate.id, action: 'no_go', reason: 'Checklist blockers recorded on the gate' }, { onSuccess: (g) => setGate(g) })}>NO-GO</button>
            </>)}
            {gate.status === 'go' && (
              <button type="button" disabled={readinessDecide.isPending}
                onClick={() => readinessDecide.mutate({ id: gate.id, action: 'start_hypercare' }, { onSuccess: (g) => setGate(g) })}>Start Hypercare</button>
            )}
            {gate.status === 'in_hypercare' && (
              <button type="button" disabled={readinessDecide.isPending}
                onClick={() => readinessDecide.mutate({ id: gate.id, action: 'exit_hypercare' }, { onSuccess: (g) => setGate(g) })}>Exit Hypercare</button>
            )}
          </div>
        )}
      </section>
      <section aria-label="Faults">
        {tickets.map((f) => (
          <article key={f.id}>
            <h3>{f.work_type} · {f.priority} · {f.source_ref}</h3>
            <p>{f.status}{f.sla.breached ? ' · SLA breached' : ''}</p>
            <button type="button" onClick={() => transitionTicket.mutate({ id: f.id, body: { action: 'assign' } })}>
              Assign to me
            </button>
          </article>
        ))}
        <button
          type="button"
          disabled={!siteId}
          onClick={() => createFault.mutate({
            site_id: siteId, work_type: 'CM', title: 'New fault',
          })}>
          Report fault
        </button>
      </section>
      <section aria-label="Metrics">
        <p>Uptime {metricsData?.uptime_pct ?? '—'}% · MTTR {metricsData?.mttr_hours ?? '—'}h ·
          MTBF {metricsData?.mtbf_hours ?? '—'}h · SLA {metricsData?.sla_compliance_pct ?? '—'}%</p>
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
