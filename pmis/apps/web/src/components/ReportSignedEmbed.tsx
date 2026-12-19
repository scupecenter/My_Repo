import { useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  embedUrl,
  useCreateSignedEmbed,
  useRemoveEmbedPassword,
  useRevokeSignedEmbed,
  useSetEmbedLimit,
  useSetEmbedPassword,
  useSignedEmbeds,
  type SignedEmbed,
} from '@/api/reportSignedEmbed';
import { useToast } from '@/components/Toast';

type Translate = TFunction;
const english: Translate = ((key: string, opts?: Record<string, string | number>) => {
  const text: Record<string, string> = {
    'signedEmbed.opens': '{{count}} of {{max}} opens',
    'signedEmbed.opens_no_limit': '{{count}} opens (no limit)',
    'signedEmbed.hint_strong': 'Strong enough.',
    'signedEmbed.hint_needs': 'Needs {{issues}}.',
    'signedEmbed.hint_min': 'at least {{min}} characters',
    'signedEmbed.hint_digit': 'a digit',
    'signedEmbed.hint_letter': 'a letter',
  };
  return (text[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(opts?.[name] ?? ''));
}) as unknown as Translate;

/** "3 of 5 opens" — or "3 opens (no limit)" when the embed has no view limit. */
export function openCountText(openCount: number, maxViews: number | null, t: Translate = english): string {
  return maxViews === null
    ? t('signedEmbed.opens_no_limit', { count: openCount })
    : t('signedEmbed.opens', { count: openCount, max: maxViews });
}

/** The strength hint next to the password field (the server enforces the minimum length). */
export function passwordHint(password: string, minLength: number, t: Translate = english): string {
  const issues: string[] = [];
  if (password.length < minLength) issues.push(t('signedEmbed.hint_min', { min: minLength }));
  if (!/[0-9]/.test(password)) issues.push(t('signedEmbed.hint_digit'));
  if (!/[a-zA-Z]/.test(password)) issues.push(t('signedEmbed.hint_letter'));
  return issues.length === 0 ? t('signedEmbed.hint_strong') : t('signedEmbed.hint_needs', { issues: issues.join(', ') });
}

/**
 * C1-17 (migration 10324): "my signed embeds" — the creator's list with the
 * live view counter, the password flag, and the limit/password/revoke
 * actions. The token is a bearer secret: it is shown ONCE, at creation
 * (CreatedEmbedLink below), and never again in the list. The public link is
 * refused: there is no public link.
 */
export function SignedEmbeds() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data, isLoading, isError, refetch } = useSignedEmbeds();
  const embeds = data ?? [];
  return (
    <section aria-label={t('signedEmbed.mine')}>
      <h3>{t('signedEmbed.title')}</h3>
      <p>{t('signedEmbed.note')}</p>
      {isLoading ? (
        <p role="status" aria-busy="true" data-testid="embed-loading">{t('signedEmbed.loading')}</p>
      ) : isError ? (
        <p role="alert" data-testid="embed-error">
          {t('signedEmbed.load_error')}{' '}
          <button type="button" className="btn" data-testid="embed-retry" onClick={() => void refetch()}>
            {t('signedEmbed.retry')}
          </button>
        </p>
      ) : embeds.length === 0 ? (
        <p data-testid="embed-empty">{t('signedEmbed.empty')}</p>
      ) : (
        <ul>
          {embeds.map((e) => <SignedEmbedRow key={e.id} embed={e} toast={toast} />)}
        </ul>
      )}
    </section>
  );
}

function SignedEmbedRow({ embed: e, toast }: { embed: SignedEmbed; toast: (msg: string) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [limit, setLimit] = useState(e.max_views === null ? '' : String(e.max_views));
  const [reason, setReason] = useState('');
  const setPasswordMut = useSetEmbedPassword(e.id);
  const removePasswordMut = useRemoveEmbedPassword(e.id);
  const setLimitMut = useSetEmbedLimit(e.id);
  const revokeMut = useRevokeSignedEmbed(e.id);

  const needReason = () => {
    if (reason.trim().length < 3) { toast(t('signedEmbed.reason_required')); return false; }
    return true;
  };
  const onSetPassword = () => {
    if (!needReason()) return;
    setPasswordMut.mutate({ password, reason: reason.trim() }, {
      onSuccess: () => { toast(t('signedEmbed.password_saved')); setPassword(''); },
      onError: () => toast(t('signedEmbed.password_save_failed')),
    });
  };
  const onRemovePassword = () => {
    if (!needReason()) return;
    removePasswordMut.mutate({ reason: reason.trim() }, {
      onSuccess: () => toast(t('signedEmbed.password_removed')),
      onError: () => toast(t('signedEmbed.password_remove_failed')),
    });
  };
  const onSetLimit = () => {
    if (!needReason()) return;
    const maxViews = limit.trim() === '' ? null : Number(limit);
    if (maxViews !== null && (!Number.isInteger(maxViews) || maxViews < 1)) { toast(t('signedEmbed.limit_invalid')); return; }
    setLimitMut.mutate({ max_views: maxViews, reason: reason.trim() }, {
      onSuccess: () => toast(t('signedEmbed.limit_saved')),
      onError: () => toast(t('signedEmbed.limit_save_failed')),
    });
  };
  const onRevoke = () => {
    if (!needReason()) return;
    revokeMut.mutate({ reason: reason.trim() }, {
      onSuccess: () => toast(t('signedEmbed.revoked_toast')),
      onError: () => toast(t('signedEmbed.revoke_failed')),
    });
  };

  return (
    <li data-testid={`embed-${e.id}`}>
      <strong>{e.label || e.report_name || e.report_view_id}</strong>
      <span data-testid={`embed-opens-${e.id}`}>{openCountText(e.view_count, e.max_views, t)}</span>
      <span data-testid={`embed-password-${e.id}`}>{e.has_password ? t('signedEmbed.password_set') : t('signedEmbed.no_password')}</span>
      {e.locked_until ? <span data-testid={`embed-locked-${e.id}`}>{t('signedEmbed.locked_until', { at: e.locked_until })}</span> : null}
      {e.revoked_at ? <span>{t('signedEmbed.revoked')}</span> : null}
      <label>
        {t('signedEmbed.password')}
        <input className="input" data-testid={`embed-password-input-${e.id}`} type="password" value={password} onChange={(ev) => setPassword(ev.target.value)} placeholder={t('signedEmbed.new_password')} />
      </label>
      <span data-testid={`embed-password-hint-${e.id}`}>{passwordHint(password, 8, t)}</span>
      <button type="button" className="btn" data-testid={`embed-password-save-${e.id}`} disabled={setPasswordMut.isPending || password.length < 8} onClick={onSetPassword}>
        {t('signedEmbed.set_password')}
      </button>
      {e.has_password ? (
        <button type="button" className="btn" data-testid={`embed-password-remove-${e.id}`} disabled={removePasswordMut.isPending} onClick={onRemovePassword}>
          {t('signedEmbed.remove_password')}
        </button>
      ) : null}
      <label>
        {t('signedEmbed.view_limit')}
        <input className="input" data-testid={`embed-limit-${e.id}`} type="number" min={1} value={limit} onChange={(ev) => setLimit(ev.target.value)} />
      </label>
      <button type="button" className="btn" data-testid={`embed-limit-save-${e.id}`} disabled={setLimitMut.isPending} onClick={onSetLimit}>
        {t('signedEmbed.save_limit')}
      </button>
      <label>
        {t('signedEmbed.reason')}
        <input className="input" data-testid={`embed-reason-${e.id}`} value={reason} onChange={(ev) => setReason(ev.target.value)} />
      </label>
      <button type="button" className="btn" data-testid={`embed-revoke-${e.id}`} disabled={revokeMut.isPending || e.revoked_at !== null} onClick={onRevoke}>
        {t('signedEmbed.revoke')}
      </button>
    </li>
  );
}

/** The link of a newly created embed, shown once with a copy button — the token is never shown again. */
export function CreatedEmbedLink({ token }: { token: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}${embedUrl(token)}`;
  const onCopy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
  };
  return (
    <div>
      <label>
        {t('signedEmbed.link_once')}
        <input className="input" dir="ltr" data-testid="embed-created-link" readOnly value={url} />
      </label>
      <button type="button" className="btn" data-testid="embed-created-copy" onClick={() => void onCopy()}>
        {copied ? t('signedEmbed.copied') : t('signedEmbed.copy_link')}
      </button>
    </div>
  );
}

/** Create a signed embed for one saved-view report definition. */
export function CreateSignedEmbed({ reportViewId }: { reportViewId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('30');
  const [maxViews, setMaxViews] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const create = useCreateSignedEmbed();

  const onCreate = () => {
    if (reason.trim().length < 3) { toast(t('signedEmbed.reason_required')); return; }
    const daysNum = Number(days);
    if (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > 365) { toast(t('signedEmbed.lifetime_invalid')); return; }
    const maxViewsNum = maxViews.trim() === '' ? null : Number(maxViews);
    if (maxViewsNum !== null && (!Number.isInteger(maxViewsNum) || maxViewsNum < 1)) { toast(t('signedEmbed.limit_invalid')); return; }
    create.mutate(
      { report_view_id: reportViewId, label: label.trim() || undefined, days: daysNum, max_views: maxViewsNum, password: password || undefined, reason: reason.trim() },
      {
        onSuccess: (r) => { setToken(r.token); toast(t('signedEmbed.created')); },
        onError: () => toast(t('signedEmbed.create_failed')),
      },
    );
  };

  return (
    <section aria-label={t('signedEmbed.create_title')}>
      <h3>{t('signedEmbed.create_title')}</h3>
      <label>
        {t('signedEmbed.label')}
        <input className="input" data-testid="embed-create-label" value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label>
        {t('signedEmbed.lifetime')}
        <input className="input" data-testid="embed-create-days" type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
      </label>
      <label>
        {t('signedEmbed.view_limit')}
        <input className="input" data-testid="embed-create-limit" type="number" min={1} value={maxViews} onChange={(e) => setMaxViews(e.target.value)} />
      </label>
      <label>
        {t('signedEmbed.password_optional')}
        <input className="input" data-testid="embed-create-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <span data-testid="embed-create-password-hint">{password === '' ? t('signedEmbed.no_password_hint') : passwordHint(password, 8, t)}</span>
      <label>
        {t('signedEmbed.reason')}
        <input className="input" data-testid="embed-create-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="button" className="btn btn-accent" data-testid="embed-create-submit" disabled={create.isPending} onClick={onCreate}>
        {t('signedEmbed.create')}
      </button>
      {token ? <CreatedEmbedLink token={token} /> : null}
    </section>
  );
}
