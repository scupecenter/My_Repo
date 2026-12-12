import { useReconciliation, useReportVisibility, useRunReconciliation } from '@/api/reportVisibility';

/**
 * The role-visibility panel of the Report Center (R1-8, P1-13/P1-17/P1-14; 0.15.10140). It shows the
 * caller what they may see and how deep — the live PMO type profile, the caller's portfolio memberships
 * with per-portfolio depth, and the single-engine reconciliation status (every Center report mapped to
 * exactly one PMO-09 dictionary metric). An executive never sees record drill or audit columns here.
 */
export function ReportVisibilityPanel() {
  const vis = useReportVisibility();
  const recon = useReconciliation();
  const run = useRunReconciliation();
  if (vis.isPending) return <p data-testid="visibility-loading">Loading visibility…</p>;
  if (vis.isError || !vis.data) return <p data-testid="visibility-error">Visibility could not be loaded.</p>;
  const v = vis.data;
  const drift = recon.data?.filter((x) => x.status === 'missing_metric') ?? [];
  return (
    <section aria-label="report visibility" data-testid="visibility-panel">
      <h2>What you can see</h2>
      <p data-testid="visibility-type">
        PMO type: {v.pmo_type.type} · drill depth {v.pmo_type.max_drill_depth}
        {v.pmo_type.show_variances ? ' · variances shown' : ' · variances hidden'}
        {v.pmo_type.show_audit ? ' · audit shown' : ' · audit hidden'}
      </p>
      {v.memberships.length === 0 ? (
        <p data-testid="visibility-none">You are not a member of any portfolio, so no projects are listed.</p>
      ) : (
        <ul data-testid="visibility-memberships">
          {v.memberships.map((m) => (
            <li key={`${m.portfolio_key}/${m.project_key}/${m.role_level}`}>
              {m.portfolio_key} / {m.project_key} — {m.role_level} (drill {m.depth.max_drill_depth}
              {m.depth.allow_record_drill ? ', record drill' : ', no record drill'})
            </li>
          ))}
        </ul>
      )}
      <h3>Single-engine reconciliation</h3>
      {recon.isPending ? (
        <p>Loading reconciliation…</p>
      ) : (
        <p data-testid="visibility-reconciliation">
          {recon.data?.length ?? 0} reports registered · {drift.length} missing a metric
        </p>
      )}
      <button type="button" onClick={() => run.mutate()} disabled={run.isPending}>
        Run reconciliation
      </button>
      {run.data ? (
        <p data-testid="visibility-reconcile-result">
          {run.data.status === 'ok'
            ? 'Every report maps to a live dictionary metric.'
            : run.data.status === 'deferred'
              ? 'The PMO-09 dictionary is not present yet.'
              : `Drift: ${run.data.missing_metric.join(', ')} missing from the dictionary.`}
        </p>
      ) : null}
    </section>
  );
}
