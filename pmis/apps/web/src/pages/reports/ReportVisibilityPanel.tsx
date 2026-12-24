import { useState } from 'react';
import { usePmoTypeDepth, useReconciliation, useReportVisibility, useRunReconciliation, useSetRoleDepth } from '@/api/reportVisibility';

type RoleLevel = 'executive' | 'pmo' | 'delivery';

/**
 * The role-visibility panel of the Report Center (R1-8, P1-13/P1-17/P1-14; 0.15.10140). It shows the
 * caller what they may see and how deep — the live PMO type profile, the caller's portfolio memberships
 * with per-portfolio depth, and the single-engine reconciliation status (every Center report mapped to
 * exactly one PMO-09 dictionary metric). An executive never sees record drill or audit columns here.
 */
export function ReportVisibilityPanel() {
  const vis = useReportVisibility();
  const depthProfile = usePmoTypeDepth();
  const recon = useReconciliation();
  const run = useRunReconciliation();
  const setDepth = useSetRoleDepth();
  const [level, setLevel] = useState<RoleLevel>('executive');
  const [maxDepth, setMaxDepth] = useState('');
  const [reason, setReason] = useState('');
  if (vis.isPending) return <p data-testid="visibility-loading">Loading visibility…</p>;
  if (vis.isError || !vis.data) return <p data-testid="visibility-error">Visibility could not be loaded.</p>;
  const v = vis.data;
  const roleDepth = v.role_depth[level];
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
      {depthProfile.data ? (
        <p data-testid="visibility-depth-profile">
          Depth profile: {depthProfile.data.type} · compliance {depthProfile.data.compliance_mandatory ? 'mandatory' : 'optional'} · direct management{' '}
          {depthProfile.data.direct_management ? 'on' : 'off'}
        </p>
      ) : null}
      <h3>Role depth</h3>
      <div>
        <label>
          Role level{' '}
          <select data-testid="visibility-role-level" value={level} onChange={(e) => { setLevel(e.target.value as RoleLevel); setMaxDepth(''); }}>
            <option value="executive">executive</option>
            <option value="pmo">pmo</option>
            <option value="delivery">delivery</option>
          </select>
        </label>{' '}
        <label>
          Max drill depth{' '}
          <input
            data-testid="visibility-role-max-depth"
            type="number"
            min={0}
            value={maxDepth}
            placeholder={String(roleDepth.max_drill_depth)}
            onChange={(e) => setMaxDepth(e.target.value)}
          />
        </label>{' '}
        <label>
          Reason <input data-testid="visibility-role-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>{' '}
        <button
          type="button"
          data-testid="visibility-role-save"
          disabled={!reason.trim() || setDepth.isPending}
          onClick={() =>
            setDepth.mutate({
              level,
              body: { ...roleDepth, max_drill_depth: maxDepth === '' ? roleDepth.max_drill_depth : Number(maxDepth), reason: reason.trim() },
            })
          }
        >
          Save role depth
        </button>
        {setDepth.isSuccess ? <p data-testid="visibility-role-saved">Role depth saved.</p> : null}
        {setDepth.isError ? <p data-testid="visibility-role-error">Role depth could not be saved.</p> : null}
      </div>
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
