import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOmMetrics, useOmMetricsSnapshot, type OmMetricsReport } from '@/api/omMetrics';

/** O&M metrics (202612311202): uptime/MTTR/MTBF/SLA/DLP aging for one project
 *  and period, with an explicit snapshot save. Off by default server-side;
 *  the panel only reads until an admin enables om.metrics in Settings. */
export function OmMetricsPanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (en: string, arText: string) => (ar ? arText : en);
  const [projectId, setProjectId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useOmMetrics(projectId.trim() || null, from, to);
  const snap = useOmMetricsSnapshot();
  const r: OmMetricsReport | undefined = q.data;
  return (
    <section className="space-y-2" data-testid="om-metrics-panel">
      <h2 className="font-semibold">{L('O&M metrics', 'مقاييس التشغيل والصيانة')}</h2>
      <div className="grid gap-2 md:grid-cols-3">
        <label className="text-sm font-semibold">{L('Project ID', 'معرف المشروع')}
          <input className="input mt-1 font-normal" value={projectId}
            onChange={(e) => setProjectId(e.target.value)} /></label>
        <label className="text-sm font-semibold">{L('Period from', 'الفترة من')}
          <input className="input mt-1 font-normal" type="date" value={from}
            onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm font-semibold">{L('Period to', 'الفترة إلى')}
          <input className="input mt-1 font-normal" type="date" value={to}
            onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {q.isError && <p className="text-sm text-red-600">{String(q.error)}</p>}
      {r && (
        <p className="text-sm" data-testid="om-metrics-report">
          {L('Uptime', 'التوفر')}: {r.uptime_pct ?? '—'}% · MTTR: {r.mttr_hours ?? '—'}h ·
          MTBF: {r.mtbf_hours ?? '—'}h · SLA: {r.sla_compliance_pct ?? '—'}% ·
          {L('failures', 'الأعطال')}: {r.failures} · DLP 91+: {r.dlp_aging.bucket_91_plus}
        </p>
      )}
      <button className="btn" type="button" disabled={!projectId.trim() || !from || !to || snap.isPending}
        onClick={() => snap.mutate({ project_id: projectId.trim(), period_from: from, period_to: to })}>
        {L('Save snapshot', 'حفظ لقطة')}
      </button>
      {snap.isError && <p className="text-sm text-red-600">{String(snap.error)}</p>}
    </section>
  );
}
