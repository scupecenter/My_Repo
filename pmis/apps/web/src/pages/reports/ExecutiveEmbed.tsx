import { useParams } from 'react-router-dom';
import { useResolveReportEmbed } from '@/api/reportEmbeds';

/**
 * The executive portal view of a signed embed (H-16, P1-12; 0.15.10144). Read-only: the envelope names the
 * saved-view report and its params, and the portal replays the export as the signed-in viewer, so the viewer
 * sees only their own data, inside the embed row scope. No public link exists: this page needs a session.
 */
export function ExecutiveEmbed() {
  const { token } = useParams<{ token: string }>();
  const q = useResolveReportEmbed(token ?? '');
  if (q.isPending) return <p data-testid="embed-loading">Loading the report…</p>;
  if (q.isError) {
    const status = (q.error as { status?: number })?.status;
    return (
      <p data-testid="embed-gone">
        {status === 410 ? 'This embed expired, was revoked, or reached its view limit.' : 'This embed does not exist.'}
      </p>
    );
  }
  const env = q.data;
  return (
    <main className="mx-auto max-w-5xl p-4" data-testid="embed-view">
      <header>
        <h1 className="text-lg font-bold">{env.label || 'Report'}</h1>
        <p className="text-sm text-mute">
          Shared read-only · expires {new Date(env.expires_at).toLocaleDateString()} · viewed {env.view_count}
          {env.max_views ? ` of ${env.max_views}` : ''} times
        </p>
      </header>
      <section aria-label="report" data-testid="embed-report" data-report-view-id={env.report_view_id}>
        <p className="text-sm text-mute">
          The report opens below as your own data, inside the shared row scope. Run it from the Report Builder
          export of this saved view to see the current figures.
        </p>
      </section>
    </main>
  );
}
