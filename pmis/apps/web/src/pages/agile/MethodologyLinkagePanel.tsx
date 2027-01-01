import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Table } from '@/components/Table';
import {
  useAcceptCustody, useConfirmOutput, useConvertOutput, useCreateCustody,
  useCreateHandoverBatch, useHandOverBatch, useLinkCeremony, useProposeOutput,
  useLinkageReport, useProjectLinkage, type LinkageReportRow,
} from '@/api/methodology-linkage';

/** The four delivery methodologies the report always shows, in order. */
const REPORT_METHODOLOGIES = ['waterfall', 'scrum', 'kanban', 'hybrid'] as const;
const zeroRow = (m: string): LinkageReportRow => ({
  delivery_methodology: m, projects: 0, open_items: 0, done_items: 0,
  blocked_items: 0, active_sprints: 0, handed_over_releases: 0, ceremonies: 0,
  outputs_proposed: 0, outputs_converted: 0, handover_open: 0, handover_done: 0,
});

/** Linkage/automation panel (202612302015): ceremonies linked to Connect
 * meetings, proposed outputs confirmed by a human then converted, PAC/DLP/
 * FAC handover batches with custody acceptance, governance anchors and the
 * live methodology-aware report with CSV export. AI is local, read-only. */
export function MethodologyLinkagePanel({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const q = useProjectLinkage(projectId, true);
  const report = useLinkageReport(projectId, true);
  const confirm = useConfirmOutput(projectId);
  const convert = useConvertOutput(projectId);
  const handOver = useHandOverBatch(projectId);
  const accept = useAcceptCustody(projectId);
  const linkCeremony = useLinkCeremony(projectId);
  const proposeOutput = useProposeOutput(projectId);
  const createBatch = useCreateHandoverBatch(projectId);
  const createCustody = useCreateCustody(projectId);
  const [meetingId, setMeetingId] = useState('');
  const [ceremonyKind, setCeremonyKind] = useState('sprint_planning');
  const [outputTitle, setOutputTitle] = useState('');
  const [outputOwner, setOutputOwner] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [batchOwner, setBatchOwner] = useState('');
  const [assetRef, setAssetRef] = useState('');
  const reason = t('methodology.linkage_reason');
  if (q.isError) {
    return <p role="alert" className="card p-3" data-testid="linkage-error">{errText(q.error, t)}</p>;
  }
  if (!q.data) return <QueryFallback queries={[q]} testid="linkage-loading" />;
  const d = q.data;
  // All four methodologies render even when the report has no row for one
  // yet (zero counts); any extra methodology the server returns follows.
  const reportRows: LinkageReportRow[] = report.data ? [
    ...REPORT_METHODOLOGIES.map((m) =>
      report.data.by_methodology.find((r) => r.delivery_methodology === m) ?? zeroRow(m)),
    ...report.data.by_methodology.filter((r) =>
      !(REPORT_METHODOLOGIES as readonly string[]).includes(r.delivery_methodology)),
  ] : REPORT_METHODOLOGIES.map(zeroRow);
  const busy = confirm.isPending || convert.isPending || handOver.isPending || accept.isPending || linkCeremony.isPending || proposeOutput.isPending || createBatch.isPending || createCustody.isPending;
  const err = confirm.error ?? convert.error ?? handOver.error ?? accept.error ?? linkCeremony.error ?? proposeOutput.error ?? createBatch.error ?? createCustody.error;
  return (
    <section data-testid="agile-panel-linkage" className="space-y-4 text-sm">
      <p data-testid="linkage-governance">
        {t('methodology.linkage_governance')}: CCB {d.governance.ccb_mode ?? '—'} ·{' '}
        {t('methodology.linkage_fallback')}: {d.governance.fallback_authority ?? '—'} ·{' '}
        AI: local · can_execute=false · {t('methodology.human_in_the_loop')}
      </p>
      {err && <p role="alert" className="card p-3" data-testid="linkage-action-error">{errText(err, t)}</p>}

      <div className="space-y-2">
        <h2 className="font-semibold">{t('methodology.linkage_ceremonies')}</h2>
        {d.ceremonies.length === 0 && <p data-testid="linkage-no-ceremonies">{t('methodology.linkage_empty')}</p>}
        <div className="flex flex-wrap gap-2">
          <input className="input" data-testid="linkage-meeting-id" placeholder={t('methodology.linkage_meeting_id')}
            value={meetingId} onChange={(e) => setMeetingId(e.target.value)} />
          <select className="input" data-testid="linkage-ceremony-kind" value={ceremonyKind}
            onChange={(e) => setCeremonyKind(e.target.value)}>
            {['sprint_planning','daily_standup','sprint_review','sprint_retro','backlog_refinement','kanban_replenishment','kanban_review','gate_review','steering','ccb','release_handover','waterfall_milestone'].map((k) => (
              <option key={k} value={k}>{t(`methodology.ceremony_${k}`)}</option>))}
          </select>
          <button type="button" className="btn btn-accent" disabled={busy || !meetingId}
            data-testid="linkage-link-meeting"
            onClick={() => linkCeremony.mutate({ meeting_id: meetingId, ceremony_kind: ceremonyKind, reason })}>
            {t('methodology.linkage_link_meeting')}
          </button>
        </div>
        {d.ceremonies.map((c) => (
          <article key={c.id} className="card p-3" data-testid={`linkage-ceremony-${c.id}`}>
            <p className="font-medium">{c.meeting_title}</p>
            <p className="text-xs text-mute">
              {t(`methodology.ceremony_${c.ceremony_kind}`)} · {t(`methodology.${c.methodology}`)}
              {c.gate_code ? ` · ${c.gate_code}` : ''} · {c.starts_at.slice(0, 16).replace('T', ' ')}
            </p>
            <div className="flex flex-wrap gap-2">
              <input className="input" data-testid={`linkage-output-title-${c.id}`} placeholder={t('methodology.linkage_add_output')}
                value={outputTitle} onChange={(e) => setOutputTitle(e.target.value)} />
              <input className="input" data-testid={`linkage-output-owner-${c.id}`} placeholder={t('methodology.linkage_owner_id')}
                value={outputOwner} onChange={(e) => setOutputOwner(e.target.value)} />
              <button type="button" className="btn" disabled={busy || !outputTitle || !outputOwner}
                data-testid={`linkage-add-output-${c.id}`}
                onClick={() => proposeOutput.mutate({ link_id: c.id, output_kind: 'action', title: outputTitle,
                  owner_id: outputOwner, due_at: new Date(Date.now() + 7 * 86400000).toISOString(), reason })}>
                {t('methodology.linkage_add_output')}
              </button>
            </div>
          </article>
        ))}
      </div>

      <div className="space-y-2">
        <h2 className="font-semibold">{t('methodology.linkage_outputs')}</h2>
        {d.outputs.map((o) => (
          <article key={o.id} className="card space-y-1 p-3" data-testid={`linkage-output-${o.id}`}>
            <p className="font-medium">{o.title}</p>
            <p className="text-xs text-mute">
              {t(`methodology.output_${o.output_kind}`)} · {t(`methodology.output_status_${o.status}`)}
              {' · '}{t('methodology.due')}: {o.due_at.slice(0, 10)}
              {o.owner_absent ? ` · ${t('methodology.absent')}${o.delegate_user_id ? ` · ${t('methodology.covered')}` : ` · ${t('methodology.not_covered')}`}` : ''}
              {o.converted_kind ? ` · ${o.converted_kind}` : ''}
            </p>
            {o.status === 'proposed' && (
              <button type="button" className="btn btn-accent" disabled={busy}
                data-testid={`linkage-confirm-${o.id}`}
                onClick={() => confirm.mutate({ output: o, reason })}>
                {t('methodology.linkage_confirm')}
              </button>
            )}
            {o.status === 'confirmed' && (
              <button type="button" className="btn btn-accent" disabled={busy}
                data-testid={`linkage-convert-${o.id}`}
                onClick={() => convert.mutate({ output: o, reason })}>
                {t('methodology.linkage_convert')}
              </button>
            )}
          </article>
        ))}
      </div>

      <div className="space-y-2">
        <h2 className="font-semibold">{t('methodology.linkage_handover')}</h2>
        <div className="flex flex-wrap gap-2">
          <input className="input" data-testid="linkage-batch-code" placeholder={t('methodology.linkage_batch_code')}
            value={batchCode} onChange={(e) => setBatchCode(e.target.value)} />
          <input className="input" data-testid="linkage-batch-owner" placeholder={t('methodology.linkage_owner_id')}
            value={batchOwner} onChange={(e) => setBatchOwner(e.target.value)} />
          <button type="button" className="btn btn-accent" disabled={busy || !batchCode || !batchOwner}
            data-testid="linkage-create-batch"
            onClick={() => createBatch.mutate({ batch_code: batchCode, acceptance_stage: 'pac',
              owner_id: batchOwner, due_at: new Date(Date.now() + 30 * 86400000).toISOString(), reason })}>
            {t('methodology.linkage_create_batch')}
          </button>
        </div>
        {d.handover_batches.map((b) => (
          <article key={b.id} className="card space-y-1 p-3" data-testid={`linkage-batch-${b.id}`}>
            <p className="font-medium">{b.batch_code} · {b.acceptance_stage.toUpperCase()}</p>
            <p className="text-xs text-mute">
              {b.status} · {t('methodology.due')}: {b.due_at.slice(0, 10)} ·{' '}
              {t('methodology.linkage_custody')}: {b.custody_accepted}/{b.custody_total}
              {b.om_workflow_ref ? ` · O&M ${b.om_workflow_ref}` : ''}
            </p>
            {b.status !== 'handed_over' && (
              <button type="button" className="btn" disabled={busy}
                data-testid={`linkage-handover-${b.id}`}
                onClick={() => handOver.mutate({ batch: b, reason })}>
                {t('methodology.linkage_hand_over')}
              </button>
            )}
            <div className="flex flex-wrap gap-2">
              <input className="input" data-testid={`linkage-asset-ref-${b.id}`} placeholder={t('methodology.linkage_asset_ref')}
                value={assetRef} onChange={(e) => setAssetRef(e.target.value)} />
              <button type="button" className="btn" disabled={busy || !assetRef || !batchOwner}
                data-testid={`linkage-add-custody-${b.id}`}
                onClick={() => createCustody.mutate({ batch_id: b.id, from_user_id: b.owner_id,
                  to_user_id: batchOwner, asset_ref: assetRef, reason })}>
                {t('methodology.linkage_add_custody')}
              </button>
            </div>
          </article>
        ))}
        {d.custody_transfers.filter((c) => c.status === 'pending').map((c) => (
          <article key={c.id} className="card space-y-1 p-3" data-testid={`linkage-custody-${c.id}`}>
            <p>{t('methodology.linkage_custody')}: {c.asset_ref}</p>
            <button type="button" className="btn" disabled={busy}
              data-testid={`linkage-accept-custody-${c.id}`}
              onClick={() => accept.mutate({ custody: c, reason })}>
              {t('methodology.linkage_accept_custody')}
            </button>
          </article>
        ))}
      </div>

      <div className="space-y-2">
        <h2 className="font-semibold">{t('methodology.linkage_report')}</h2>
        {!report.data && <QueryFallback queries={[report]} testid="linkage-report-loading" />}
        {report.data && (
          <>
            <p data-testid="linkage-report-totals">
              {t('methodology.linkage_total_projects')}: {report.data.total_projects} ·{' '}
              {t('methodology.linkage_double_counted')}: {report.data.double_counted}
            </p>
            <Table caption={t('methodology.linkage_report')}
              className="w-full text-start" data-testid="linkage-report-table">
              <thead><tr>
                <th scope="col">{t('methodology.title')}</th>
                <th scope="col">{t('methodology.linkage_projects')}</th>
                <th scope="col">{t('methodology.linkage_open_items')}</th>
                <th scope="col">{t('methodology.linkage_outputs')}</th>
                <th scope="col">{t('methodology.linkage_handover')}</th>
              </tr></thead>
              <tbody>
                {reportRows.map((r) => (
                  <tr key={r.delivery_methodology} data-testid={`linkage-report-${r.delivery_methodology}`}>
                    <td>{t(`methodology.${r.delivery_methodology}`)}</td>
                    <td>{r.projects}</td><td>{r.open_items}</td>
                    <td>{r.outputs_converted}/{r.outputs_proposed + r.outputs_converted}</td>
                    <td>{r.handover_done}/{r.handover_open + r.handover_done}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <a className="btn" data-testid="linkage-export-csv"
              href={`${API_BASE}/methodology/linkage-report?project_id=${encodeURIComponent(projectId)}&format=csv`}>
              {t('methodology.linkage_export_csv')}
            </a>
          </>
        )}
      </div>
    </section>
  );
}
