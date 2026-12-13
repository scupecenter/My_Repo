import { useState } from 'react';
import {
  embedUrl,
  useCreateReportEmbed,
  useRemoveReportEmbedPassword,
  useReportEmbeds,
  useRevokeReportEmbed,
  useSetReportEmbedLimit,
  useSetReportEmbedPassword,
  type ReportEmbed,
} from '@/api/reportEmbeds';
import { useToast } from '@/components/Toast';

/** "3 of 5 opens" — or "3 opens (no limit)" when the embed has no view limit. */
export function openCountText(openCount: number, maxViews: number | null): string {
  return maxViews === null ? `${openCount} opens (no limit)` : `${openCount} of ${maxViews} opens`;
}

/** The strength hint next to the password field (the server enforces the minimum length). */
export function passwordHint(password: string, minLength: number): string {
  const issues: string[] = [];
  if (password.length < minLength) issues.push(`at least ${minLength} characters`);
  if (!/[0-9]/.test(password)) issues.push('a digit');
  if (!/[a-zA-Z]/.test(password)) issues.push('a letter');
  return issues.length === 0 ? 'Strong enough.' : `Needs ${issues.join(', ')}.`;
}

/**
 * "My signed embeds" (migration 10144) — the creator's list with the
 * live view counter, the password flag, and the limit/password/revoke
 * actions. The token is a bearer secret: it is shown ONCE, at creation
 * (CreatedEmbedLink below), and never again in the list. The public link is
 * refused: there is no public link.
 */
export function SignedEmbeds() {
  const toast = useToast();
  const { data } = useReportEmbeds();
  const embeds = data ?? [];
  return (
    <section aria-label="My signed embeds">
      <h3>Signed embeds</h3>
      <p>
        A signed embed shares one saved-view report with a signed-in viewer — never a public link, and the viewer
        only ever sees their own data. At the view limit it stops working; a password, when set, is asked on open.
      </p>
      {embeds.length === 0 ? <p>No signed embeds yet.</p> : null}
      <ul>
        {embeds.map((e) => <SignedEmbedRow key={e.id} embed={e} toast={toast} />)}
      </ul>
    </section>
  );
}

function SignedEmbedRow({ embed: e, toast }: { embed: ReportEmbed; toast: (msg: string) => void }) {
  const [password, setPassword] = useState('');
  const [limit, setLimit] = useState(e.max_views === null ? '' : String(e.max_views));
  const [reason, setReason] = useState('');
  const setPasswordMut = useSetReportEmbedPassword(e.id);
  const removePasswordMut = useRemoveReportEmbedPassword(e.id);
  const setLimitMut = useSetReportEmbedLimit(e.id);
  const revokeMut = useRevokeReportEmbed();

  const needReason = () => {
    if (reason.trim().length < 3) { toast('A reason of at least 3 characters is required.'); return false; }
    return true;
  };
  const onSetPassword = () => {
    if (!needReason()) return;
    setPasswordMut.mutate({ password, reason: reason.trim() }, {
      onSuccess: () => { toast('Embed password set. The old password no longer works.'); setPassword(''); },
      onError: () => toast('Setting the embed password failed.'),
    });
  };
  const onRemovePassword = () => {
    if (!needReason()) return;
    removePasswordMut.mutate({ reason: reason.trim() }, {
      onSuccess: () => toast('Embed password removed.'),
      onError: () => toast('Removing the embed password failed.'),
    });
  };
  const onSetLimit = () => {
    if (!needReason()) return;
    const maxViews = limit.trim() === '' ? null : Number(limit);
    if (maxViews !== null && (!Number.isInteger(maxViews) || maxViews < 1)) { toast('The view limit is a whole number of at least 1, or empty for no limit.'); return; }
    setLimitMut.mutate({ max_views: maxViews, reason: reason.trim() }, {
      onSuccess: () => toast('View limit saved.'),
      onError: () => toast('Saving the view limit failed.'),
    });
  };
  const onRevoke = () => {
    if (!needReason()) return;
    revokeMut.mutate({ id: e.id, reason: reason.trim() }, {
      onSuccess: () => toast('Embed revoked.'),
      onError: () => toast('Revoking the embed failed.'),
    });
  };

  return (
    <li data-testid={`embed-${e.id}`}>
      <strong>{e.label || e.report_name || e.report_view_id}</strong>
      <span data-testid={`embed-opens-${e.id}`}>{openCountText(e.view_count, e.max_views)}</span>
      <span data-testid={`embed-password-${e.id}`}>{e.has_password ? 'Password set' : 'No password'}</span>
      {e.locked_until ? <span data-testid={`embed-locked-${e.id}`}>Locked until {e.locked_until}</span> : null}
      {e.revoked_at ? <span>Revoked</span> : null}
      <label>
        Password
        <input data-testid={`embed-password-input-${e.id}`} type="password" value={password} onChange={(ev) => setPassword(ev.target.value)} placeholder="New password" />
      </label>
      <span data-testid={`embed-password-hint-${e.id}`}>{passwordHint(password, 8)}</span>
      <button type="button" data-testid={`embed-password-save-${e.id}`} disabled={setPasswordMut.isPending || password.length < 8} onClick={onSetPassword}>
        Set password
      </button>
      {e.has_password ? (
        <button type="button" data-testid={`embed-password-remove-${e.id}`} disabled={removePasswordMut.isPending} onClick={onRemovePassword}>
          Remove password
        </button>
      ) : null}
      <label>
        View limit (empty = no limit)
        <input data-testid={`embed-limit-${e.id}`} type="number" min={1} value={limit} onChange={(ev) => setLimit(ev.target.value)} />
      </label>
      <button type="button" data-testid={`embed-limit-save-${e.id}`} disabled={setLimitMut.isPending} onClick={onSetLimit}>
        Save limit
      </button>
      <label>
        Reason
        <input data-testid={`embed-reason-${e.id}`} value={reason} onChange={(ev) => setReason(ev.target.value)} />
      </label>
      <button type="button" data-testid={`embed-revoke-${e.id}`} disabled={revokeMut.isPending || e.revoked_at !== null} onClick={onRevoke}>
        Revoke
      </button>
    </li>
  );
}

/** The link of a newly created embed, shown once with a copy button — the token is never shown again. */
export function CreatedEmbedLink({ token }: { token: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}${embedUrl(token)}`;
  const onCopy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
  };
  return (
    <div>
      <label>
        Embed link (shown once — copy it now)
        <input data-testid="embed-created-link" readOnly value={url} />
      </label>
      <button type="button" data-testid="embed-created-copy" onClick={() => void onCopy()}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}

/** Create a signed embed for one saved-view report definition. */
export function CreateSignedEmbed({ reportViewId }: { reportViewId: string }) {
  const toast = useToast();
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('30');
  const [maxViews, setMaxViews] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const create = useCreateReportEmbed();

  const onCreate = () => {
    if (reason.trim().length < 3) { toast('A reason of at least 3 characters is required.'); return; }
    const daysNum = Number(days);
    if (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 365) { toast('The lifetime is 1 to 365 days.'); return; }
    const maxViewsNum = maxViews.trim() === '' ? null : Number(maxViews);
    if (maxViewsNum !== null && (!Number.isInteger(maxViewsNum) || maxViewsNum < 1)) { toast('The view limit is a whole number of at least 1, or empty for no limit.'); return; }
    create.mutate(
      { report_view_id: reportViewId, label: label.trim() || undefined, days: daysNum, max_views: maxViewsNum, password: password || undefined, reason: reason.trim() },
      {
        onSuccess: (r) => { setToken(r.token); toast('Signed embed created. Copy the link now — it is shown once.'); },
        onError: () => toast('Creating the signed embed failed.'),
      },
    );
  };

  return (
    <section aria-label="Create a signed embed">
      <h3>Create a signed embed</h3>
      <label>
        Label
        <input data-testid="embed-create-label" value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        Lifetime (days)
        <input data-testid="embed-create-days" type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
      </label>
      <label>
        View limit (empty = no limit)
        <input data-testid="embed-create-limit" type="number" min={1} value={maxViews} onChange={(e) => setMaxViews(e.target.value)} />
      </label>
      <label>
        Password (optional)
        <input data-testid="embed-create-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <span data-testid="embed-create-password-hint">{password === '' ? 'No password — a signed-in viewer with the report right opens it.' : passwordHint(password, 8)}</span>
      <label>
        Reason
        <input data-testid="embed-create-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="button" data-testid="embed-create-submit" disabled={create.isPending} onClick={onCreate}>
        Create signed embed
      </button>
      {token ? <CreatedEmbedLink token={token} /> : null}
    </section>
  );
}
