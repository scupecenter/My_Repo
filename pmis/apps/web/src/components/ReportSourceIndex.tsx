import { useState } from 'react';
import {
  useCertification,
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
export function SourceCard({ source, staleDays }: { source: SourceStat; staleDays: number }) {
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
export function CertifiedBadge({ reportKey }: { reportKey: string }) {
  const { data } = useCertification(reportKey);
  if (!data || !data.certified) return null;
  return (
    <span data-testid={`certified-badge-${reportKey}`} title={data.expires_at ? `Certified until ${data.expires_at}` : 'Certified'}>
      Certified
    </span>
  );
}

/** C1-14: the certification panel of one report — request, grant, revoke, with the full log. */
export function CertificationPanel({ reportKey }: { reportKey: string }) {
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
      <h3>Certification</h3>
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
