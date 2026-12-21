import { useState } from 'react';
import {
  useCertification,
  useCreateReportVersion,
  useDecideReportVersion,
  useGovernanceSettings,
  useQualityMonitor,
  useReportVersions,
  useRollbackReportVersion,
  useSaveGovernanceSettings,
  useSubmitReportVersion,
  useGrantCertification,
  useLineage,
  useRefreshSource,
  useRequestCertification,
  useRevokeCertification,
  useSourceIndex,
  type SourceStat,
} from '@/api/reportSourceIndex';
import { useToast } from '@/components/Toast';

/** The quality badge of one source (ok / warning / critical, with the measurement time). */
export function qualityLabel(status: SourceStat['quality_status']): string {
  return status === 'ok' ? 'Healthy' : status === 'warning' ? 'Warning' : 'Critical';
}

export function isStale(source: SourceStat, staleDays: number): boolean {
  if (!source.last_updated_at) return false;
  return Date.now() - new Date(source.last_updated_at).getTime() > staleDays * 24 * 60 * 60 * 1000;
}

/** C1-14 (migration 10321): one source card of the index — row count, last update (+ stale tag), quality status. */
function SourceCard({ source, staleDays }: { source: SourceStat; staleDays: number }) {
  const toast = useToast();
  const refresh = useRefreshSource();
  const stale = source.stale || isStale(source, staleDays);
  return (
    <article data-testid={`source-card-${source.source_key}`}>
      <h4>{source.register_key}</h4>
      <p data-testid={`source-rows-${source.source_key}`}>
        {source.row_count === null ? 'Row count unavailable' : `≈ ${source.row_count.toLocaleString()} rows`}
      </p>
      <p data-testid={`source-updated-${source.source_key}`}>
        {source.last_updated_at ? `Last update: ${new Date(source.last_updated_at).toLocaleString()}` : 'Never updated'}
        {stale ? ' — Stale' : ''}
      </p>
      <p data-testid={`source-quality-${source.source_key}`}>
        Quality: {qualityLabel(source.quality_status)}
        {source.quality_measured_at ? ` (measured ${new Date(source.quality_measured_at).toLocaleString()})` : ''}
      </p>
      <button type="button" data-testid={`source-refresh-${source.source_key}`} disabled={refresh.isPending}
        onClick={() => refresh.mutate(source.source_key, { onError: () => toast('Refreshing the source failed.') })}>
        Refresh
      </button>
    </article>
  );
}

/** The certified badge + the certified-only filter state for the library. */
function CertifiedBadge({ reportKey }: { reportKey: string }) {
  const { data } = useCertification(reportKey);
  if (!data || !data.certified) return null;
  return (
    <span data-testid={`certified-badge-${reportKey}`} title={data.expires_at ? `Certified until ${data.expires_at}` : 'Certified'}>
      Certified
    </span>
  );
}

/** C1-14: the certification panel of one report — request, grant, revoke, with the full log. */
export function CertificationPanel({ reportKey, definition, lang = 'en' }: {
  reportKey: string; definition?: Record<string, unknown>; lang?: 'en' | 'ar';
}) {
  const toast = useToast();
  const { data } = useCertification(reportKey);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const request = useRequestCertification(reportKey);
  const grant = useGrantCertification(reportKey);
  const revoke = useRevokeCertification(reportKey);
  const needReason = () => {
    if (reason.trim().length < 3) { toast('A reason of at least 3 characters is required.'); return false; }
    return true;
  };
  return (
    <section aria-label="Certification">
      <h3>Certification <CertifiedBadge reportKey={reportKey} /></h3>
      <p data-testid="cert-status">Status: {data?.status ?? 'loading…'}</p>
      {data?.expires_at ? <p>Expires: {new Date(data.expires_at).toLocaleDateString()}</p> : null}
      <label>Note<input data-testid="cert-note" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <label>Reason<input data-testid="cert-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" data-testid="cert-request" disabled={request.isPending}
        onClick={() => request.mutate({ note: note.trim() || undefined }, { onError: () => toast('Requesting certification failed.') })}>
        Request certification
      </button>
      <button type="button" data-testid="cert-grant" disabled={grant.isPending}
        onClick={() => needReason() && grant.mutate({ note: note.trim() || undefined, reason: reason.trim() }, { onError: () => toast('Granting certification failed.') })}>
        Grant certification
      </button>
      <button type="button" data-testid="cert-revoke" disabled={revoke.isPending}
        onClick={() => needReason() && revoke.mutate({ note: note.trim() || undefined, reason: reason.trim() }, { onError: () => toast('Revoking certification failed.') })}>
        Revoke certification
      </button>
      <ul>
        {(data?.log ?? []).map((l, i) => (
          <li key={i}>{l.action} — {new Date(l.created_at).toLocaleString()}{l.note ? ` — ${l.note}` : ''}</li>
        ))}
      </ul>
      {definition ? <ReportGovernancePanel reportKey={reportKey} definition={definition} lang={lang} /> : null}
    </section>
  );
}

/** C1-14: the lineage graph of a report (source → column → report), as a readable list with deep links. */
export function LineageGraph({ reportKey, visible }: { reportKey: string; visible?: string[] }) {
  const { data } = useLineage(reportKey, visible);
  if (!data) return <p>Loading lineage…</p>;
  if (!data.snapshot) return <p data-testid="lineage-empty">No lineage snapshot yet for this report.</p>;
  return (
    <section aria-label="Lineage">
      <h3>Lineage</h3>
      <ul>
        {data.nodes.map((n) => (
          <li key={n.id} data-testid={`lineage-node-${n.id}`}>
            {n.kind}: {n.label}
            {n.kind === 'source' && n.source_key ? ` (${n.source_key})` : ''}
          </li>
        ))}
      </ul>
      <p>{data.edges.length} link(s) from source to report.</p>
    </section>
  );
}

/** C1-14: the source index — the cards of every visible source. */
export function SourceIndex({ visibleKeys }: { visibleKeys?: string[] }) {
  const { data } = useSourceIndex(visibleKeys);
  if (!data) return <p>Loading sources…</p>;
  return (
    <section aria-label="Source index">
      <h3>Data sources</h3>
      {data.sources.map((s) => <SourceCard key={s.source_key} source={s} staleDays={data.settings.stale_days} />)}
      {data.sources.length === 0 ? <p>No sources yet — refresh a source to populate the index.</p> : null}
    </section>
  );
}

const GOV_LABELS = {
  en: {
    versions: 'Definition versions and approval', approved: 'Published (approved) version', certified: 'Certified version', stale: 'certification is stale', none: 'No versions yet.',
    create: 'Create draft version', submit: 'Submit for review', approve: 'Approve', reject: 'Reject',
    rollback: 'Rollback to this version', reason: 'Reason', note: 'Note',
    quality: 'Quality monitor', qualityNone: 'No quality history yet.',
    settings: 'Governance settings', saveReason: 'Reason (at least 3 characters)',
    setting: {
      versioning_enabled: 'Versioning', approval_required: 'Approval required',
      separation_of_duties: 'Separation of duties',
      require_approved_for_certification: 'Certification needs an approved version',
      quality_monitor_enabled: 'Quality monitor',
    } as Record<string, string>,
  },
  ar: {
    versions: 'إصدارات التعريف والاعتماد', approved: 'الإصدار المنشور (المعتمد)', certified: 'الإصدار المُعتمد بشهادة', stale: 'الشهادة قديمة', none: 'لا إصدارات بعد.',
    create: 'إنشاء إصدار مسودة', submit: 'إرسال للمراجعة', approve: 'اعتماد', reject: 'رفض',
    rollback: 'الرجوع إلى هذا الإصدار', reason: 'السبب', note: 'ملاحظة',
    quality: 'مراقبة الجودة', qualityNone: 'لا سجل جودة بعد.',
    settings: 'إعدادات الحوكمة', saveReason: 'السبب (3 أحرف على الأقل)',
    setting: {
      versioning_enabled: 'الإصدارات', approval_required: 'الاعتماد مطلوب',
      separation_of_duties: 'فصل المهام',
      require_approved_for_certification: 'الاعتماد يحتاج إصداراً معتمداً',
      quality_monitor_enabled: 'مراقبة الجودة',
    } as Record<string, string>,
  },
} as const;

/**
 * Governance (11711): definition versions with the approval workflow
 * (draft -> in review -> approved/rejected, rollback copies into a new
 * draft), the quality monitor over source history, and the full governance
 * settings. Certification itself stays the panel above.
 */
function ReportGovernancePanel({ reportKey, definition, lang = 'en' }: {
  reportKey: string; definition: Record<string, unknown>; lang?: 'en' | 'ar';
}) {
  const L = GOV_LABELS[lang];
  const toast = useToast();
  const versions = useReportVersions(reportKey);
  const settings = useGovernanceSettings();
  const saveSettings = useSaveGovernanceSettings();
  const create = useCreateReportVersion(reportKey);
  const submit = useSubmitReportVersion(reportKey);
  const decide = useDecideReportVersion(reportKey);
  const rollback = useRollbackReportVersion(reportKey);
  const monitor = useQualityMonitor(30);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const fail = () => toast(lang === 'ar' ? 'فشلت العملية.' : 'The operation failed.');
  const needReason = () => {
    if (reason.trim().length < 3) { toast(L.saveReason); return false; }
    return true;
  };
  const cfg = settings.data;
  const toggle = (key: 'versioning_enabled' | 'approval_required' | 'separation_of_duties' | 'require_approved_for_certification' | 'quality_monitor_enabled') => {
    if (!cfg || !needReason()) return;
    const { version, can_edit: _can, ...rest } = cfg;
    void _can;
    saveSettings.mutate({ version, reason: reason.trim(), settings: { ...rest, [key]: !cfg[key] } }, { onError: fail });
  };
  return (
    <section aria-label={L.versions} data-testid="report-governance">
      <h3>{L.versions}</h3>
      <p data-testid="gov-approved">{L.approved}: {versions.data?.published_version ?? versions.data?.approved_version ?? '—'}
        {versions.data?.certified_version ? ` · ${L.certified}: ${versions.data.certified_version}` : ''}
        {versions.data?.certification_stale ? ` (${L.stale})` : ''}</p>
      <label>{L.note}<input data-testid="gov-note" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <label>{L.reason}<input data-testid="gov-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" data-testid="gov-create" disabled={create.isPending}
        onClick={() => create.mutate({ definition, note: note.trim() || undefined }, { onError: fail })}>
        {L.create}
      </button>
      <ul>
        {(versions.data?.items ?? []).map((v) => (
          <li key={v.id} data-testid={`gov-version-${v.version}`}>
            <span>v{v.version} — {v.status}{v.published ? ' · published' : ''}</span>
            {(v.status === 'draft' || v.status === 'rejected') && (
              <button type="button" data-testid={`gov-submit-${v.version}`}
                onClick={() => submit.mutate(v.id as never, { onError: fail })}>{L.submit}</button>
            )}
            {v.status === 'in_review' && (
              <>
                <button type="button" data-testid={`gov-approve-${v.version}`}
                  onClick={() => needReason() && decide.mutate({ id: v.id, approve: true, note: note.trim() || undefined, reason: reason.trim() } as never, { onError: fail })}>{L.approve}</button>
                <button type="button" data-testid={`gov-reject-${v.version}`}
                  onClick={() => needReason() && decide.mutate({ id: v.id, approve: false, note: note.trim() || undefined, reason: reason.trim() } as never, { onError: fail })}>{L.reject}</button>
              </>
            )}
            <button type="button" data-testid={`gov-rollback-${v.version}`}
              onClick={() => needReason() && rollback.mutate({ version: v.version, reason: reason.trim() } as never, { onError: fail })}>{L.rollback}</button>
          </li>
        ))}
      </ul>
      {versions.data && versions.data.items.length === 0 ? <p>{L.none}</p> : null}

      <h3>{L.quality}</h3>
      {monitor.data && monitor.data.sources.length === 0 ? <p>{L.qualityNone}</p> : (
        <ul>
          {(monitor.data?.sources ?? []).map((src) => (
            <li key={src.source_key} data-testid={`gov-quality-${src.source_key}`}>
              {src.register_key}: {qualityLabel(src.current_status)}
              {src.summary.alerts.length ? ` — ${src.summary.alerts.join(', ')}` : ''}
              {` (${src.measurements})`}
            </li>
          ))}
        </ul>
      )}

      {cfg?.can_edit && (
        <div data-testid="gov-settings">
          <h3>{L.settings}</h3>
          {(['versioning_enabled', 'approval_required', 'separation_of_duties', 'require_approved_for_certification', 'quality_monitor_enabled'] as const).map((key) => (
            <label key={key}>
              <input type="checkbox" checked={cfg[key]} disabled={reason.trim().length < 3 || saveSettings.isPending}
                data-testid={`gov-setting-${key}`} onChange={() => toggle(key)} />
              {L.setting[key]}
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
