import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAdvancedOps, useSaveAdvancedOps, type AdvancedOpsSettings } from '@/api/advancedOps';
import { StageGatesSettings } from './StageGatesSettings';
import { QueryFallback } from '@/components/States';
import { QuorumPolicies } from './QuorumPolicies';
import { IncidentCapaPanel } from '@/components/IncidentCapaPanel'; // DOM-28

const AREAS = ['approval_quorum', 'vendor_sla', 'document_review', 'incident_investigation'] as const;

/**
 * Settings > Workflow > Advanced operations (GAP2-06..09, migration 9120):
 * approval quorum with parallel branches and value conditions, vendor SLA
 * penalties and periodic scorecards, document version compare/redlining with
 * multi-reviewer stamps, and incident investigation with RCA/CAPA closure.
 * Every area is off by default; external notification stays off. Stage gates (PMO-03,
 * migration 9795) are shown below: the live PMO type, the maturity target, the gates and
 * the ladder.
 */
export function AdvancedOpsScreen() {
  const { t } = useTranslation();
  const q = useAdvancedOps();
  const save = useSaveAdvancedOps();
  const [reason, setReason] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="advanced-ops-loading" />;
  const d: AdvancedOpsSettings = q.data;
  const toggle = (area: (typeof AREAS)[number], enabled: boolean) => {
    if (reason.trim().length < 3) return;
    save.mutate({
      config: { ...d.config, [area]: { ...d.config[area], enabled } },
      reason: reason.trim(), version: d.version,
    });
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-advanced-ops">
      <IncidentCapaPanel />
      <div>
        <h2 className="flex items-center gap-2 font-bold">
          <ShieldCheck size={16} aria-hidden />{t('advancedOps.title')}
        </h2>
        <p className="text-sm text-mute">{t('advancedOps.note')}</p>
      </div>
      <label className="block text-sm">
        {t('advancedOps.reason')}
        <input className="mt-1 w-full rounded border border-line bg-card2 p-2" data-testid="advanced-ops-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} disabled={!d.can_edit} />
      </label>
      <ul className="space-y-2">
        {AREAS.map((area) => (
          <li key={area} className="flex items-center justify-between gap-3 border-t border-line pt-2"
            data-testid={`advanced-ops-${area}`}>
            <span>
              <span className="font-semibold">{t(`advancedOps.${area}`)}</span>
              <span className="block text-sm text-mute">{t(`advancedOps.${area}_hint`)}</span>
            </span>
            <input type="checkbox" data-testid={`advanced-ops-toggle-${area}`}
              checked={Boolean(d.config[area]?.enabled)}
              disabled={!d.can_edit || reason.trim().length < 3 || save.isPending}
              onChange={(e) => toggle(area, e.target.checked)} />
          </li>
        ))}
      </ul>
      {d.config.approval_quorum?.enabled && <QuorumPolicies policies={d.policies ?? []} canEdit={d.can_edit} />}
      {save.isError && <p className="text-sm" data-testid="advanced-ops-error">{t('advancedOps.save_failed')}</p>}
      <StageGatesSettings />
    </section>
  );
}
