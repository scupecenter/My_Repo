import { useState } from 'react';
import { useCreateReportEmbed } from '@/api/reportEmbeds';
import { SignedEmbeds } from '@/components/ReportSignedEmbed';

/**
 * The signed-embed dialog on a report (H-16, P1-12; 0.15.10144). Creates a signed, revocable, expiring envelope
 * for the saved-view report, read-only and row-restricted per viewer. The token is shown once only, with a copy
 * button; it is never listed afterwards. This is the replacement for a public link, which is refused.
 */
export function EmbedDialog({ reportViewId, onClose }: { reportViewId: string; onClose: () => void }) {
  const create = useCreateReportEmbed();
  const [label, setLabel] = useState('');
  const [days, setDays] = useState(90);
  const [regionId, setRegionId] = useState('');
  const [maxViews, setMaxViews] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState(false);

  const submit = () => {
    create.mutate(
      {
        report_view_id: reportViewId,
        label: label.trim() || undefined,
        days,
        row_scope: regionId ? { region_id: Number(regionId) } : undefined,
        max_views: maxViews.trim() === '' ? null : Number(maxViews),
        password: password || undefined,
        reason: reason.trim(),
      },
      { onSuccess: (r) => setToken(r.token) },
    );
  };

  if (token) {
    const url = `${window.location.origin}/embed/reports/${token}`;
    return (
      <section aria-label="signed embed created" data-testid="embed-created">
        <p>The signed embed is ready. The token is shown once only — copy it now.</p>
        <p data-testid="embed-url">{url}</p>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(url);
            setCopied(true);
          }}
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <button type="button" onClick={onClose}>
          Done
        </button>
      </section>
    );
  }

  return (
    <section aria-label="create a signed embed" data-testid="embed-dialog">
      <label>
        Label
        <input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        Expires after (days)
        <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} />
      </label>
      <label>
        Limit to region (optional)
        <input type="number" min={1} max={99} value={regionId} onChange={(e) => setRegionId(e.target.value)} />
      </label>
      <label>
        View limit (empty = no limit)
        <input type="number" min={1} value={maxViews} onChange={(e) => setMaxViews(e.target.value)} />
      </label>
      <label>
        Password (optional, at least 8 characters)
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <label>
        Reason
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {create.isError ? <p data-testid="embed-error">The embed could not be created.</p> : null}
      <button type="button" onClick={submit} disabled={!reason.trim() || create.isPending}>
        Create signed embed
      </button>
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      <SignedEmbeds />
    </section>
  );
}
