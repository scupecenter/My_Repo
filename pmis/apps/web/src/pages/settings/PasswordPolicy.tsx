import { ShieldCheck } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUsers } from '@/api/admin';
import { ApiError } from '@/api/client';
import {
  useGrantPasswordExemption, usePasswordPolicy, usePasswordPolicyExemptions, useRevokePasswordExemption,
  useSetPasswordPolicy, type BreachedMode, type PasswordExemptionScope, type PasswordPolicyDoc,
} from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { fmtDateTime } from '@/lib/time';

interface Draft {
  min_length: number; max_length: number;
  require_uppercase: boolean; require_lowercase: boolean; require_digit: boolean; require_symbol: boolean;
  expiry: boolean; expiry_days: number; history_count: number;
  block_common: boolean; block_sequential: boolean; breached_mode: BreachedMode; breached_endpoint: string; block_personal: boolean;
  force_change_first_login: boolean; force_change_admin_reset: boolean; min_strength_score: number;
}

const SCOPES: PasswordExemptionScope[] = ['complexity', 'common_breached', 'personal', 'history', 'expiry', 'strength'];

/**
 * Settings, Security, Password policy (migration 9638, SEC27): the full rules a new password must meet — length,
 * complexity, expiry, previous-password history, common/breached/personal blocking, forced change and the strength
 * floor — plus the documented per-user exceptions. System Admin only; saving and granting/revoking an exception
 * need a reason and step-up, and are audited. Applies at once to registration, change, reset and admin-set
 * temporary passwords. Passwords set before a change keep working until they are changed or expire.
 */
export function PasswordPolicy() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = usePasswordPolicy(), set = useSetPasswordPolicy();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="password-policy-loading" />;
  const cur: PasswordPolicyDoc = q.data;
  const ar = i18n.language === 'ar';
  const base: Draft = {
    min_length: cur.min_length, max_length: cur.max_length,
    require_uppercase: cur.require_uppercase, require_lowercase: cur.require_lowercase,
    require_digit: cur.require_digit, require_symbol: cur.require_symbol,
    expiry: cur.expiry_days !== null, expiry_days: cur.expiry_days ?? 90, history_count: cur.history_count,
    block_common: cur.block_common, block_sequential: cur.block_sequential, breached_mode: cur.breached_mode, breached_endpoint: cur.breached_endpoint,
    block_personal: cur.block_personal, force_change_first_login: cur.force_change_first_login,
    force_change_admin_reset: cur.force_change_admin_reset, min_strength_score: cur.min_strength_score,
  };
  const d = draft ?? base;
  const patch = (p: Partial<Draft>) => setDraft({ ...d, ...p });
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const rangeBad = d.max_length <= d.min_length;
  const errs = fieldErrors(set.error);
  const save = (reason: string, done?: (ok: boolean) => void) =>
    set.mutate({
      version: cur.version, reason, min_length: d.min_length, max_length: d.max_length,
      require_uppercase: d.require_uppercase, require_lowercase: d.require_lowercase,
      require_digit: d.require_digit, require_symbol: d.require_symbol,
      expiry_days: d.expiry ? d.expiry_days : null, history_count: d.history_count,
      block_common: d.block_common, block_sequential: d.block_sequential, breached_mode: d.breached_mode, breached_endpoint: d.breached_endpoint.trim(),
      block_personal: d.block_personal, force_change_first_login: d.force_change_first_login,
      force_change_admin_reset: d.force_change_admin_reset, min_strength_score: d.min_strength_score,
    }, {
      onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); },
      onError: () => done?.(false),
    });
  const check = (testid: string, label: string, value: boolean, onChange: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={value} onChange={(e) => onChange(e.target.checked)} />{label}
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-password-policy">
      <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('passwordPolicy.title')}</h2>
      <p className="text-sm text-mute">{t('passwordPolicy.note')}</p>
      <p className="mono text-xs text-mute" data-testid="password-policy-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">{t('passwordPolicy.min_length')}
          <input className="input mt-1 w-full" dir="ltr" type="number" min={8} max={64} data-testid="password-policy-min" value={d.min_length} onChange={(e) => patch({ min_length: Number(e.target.value) })} />
        </label>
        <label className="block text-sm">{t('passwordPolicy.max_length')}
          <input className="input mt-1 w-full" dir="ltr" type="number" min={16} max={256} data-testid="password-policy-max" value={d.max_length} onChange={(e) => patch({ max_length: Number(e.target.value) })} />
        </label>
        <label className="block text-sm">{t('passwordPolicy.history_count')}
          <input className="input mt-1 w-full" dir="ltr" type="number" min={0} max={12} data-testid="password-policy-history" value={d.history_count} onChange={(e) => patch({ history_count: Number(e.target.value) })} />
          <span className="mt-1 block text-xs text-mute">{t('passwordPolicy.history_note')}</span>
        </label>
        <label className="block text-sm">{t('passwordPolicy.min_strength')}
          <input className="input mt-1 w-full" dir="ltr" type="number" min={0} max={4} data-testid="password-policy-strength" value={d.min_strength_score} onChange={(e) => patch({ min_strength_score: Number(e.target.value) })} />
        </label>
      </div>
      {rangeBad && <p role="alert" className="text-xs text-lateInk" data-testid="password-policy-range-error">{t('passwordPolicy.invalid_range')}</p>}
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('passwordPolicy.complexity')}</legend>
        {check('password-policy-uppercase', t('passwordPolicy.require_uppercase'), d.require_uppercase, (v) => patch({ require_uppercase: v }))}
        {check('password-policy-lowercase', t('passwordPolicy.require_lowercase'), d.require_lowercase, (v) => patch({ require_lowercase: v }))}
        {check('password-policy-digit', t('passwordPolicy.require_digit'), d.require_digit, (v) => patch({ require_digit: v }))}
        {check('password-policy-symbol', t('passwordPolicy.require_symbol'), d.require_symbol, (v) => patch({ require_symbol: v }))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('passwordPolicy.blocking')}</legend>
        {check('password-policy-block-common', t('passwordPolicy.block_common'), d.block_common, (v) => patch({ block_common: v }))}
        {check('password-policy-block-sequential', t('passwordPolicy.block_sequential'), d.block_sequential, (v) => patch({ block_sequential: v }))}
        {check('password-policy-block-personal', t('passwordPolicy.block_personal'), d.block_personal, (v) => patch({ block_personal: v }))}
        <label className="block text-sm">{t('passwordPolicy.breached_mode')}
          <select className="input mt-1 w-full" data-testid="password-policy-breached-mode" value={d.breached_mode}
            onChange={(e) => patch({ breached_mode: e.target.value as BreachedMode })}>
            <option value="off">{t('passwordPolicy.breached_off')}</option>
            <option value="fail_open">{t('passwordPolicy.breached_fail_open')}</option>
            <option value="fail_closed">{t('passwordPolicy.breached_fail_closed')}</option>
          </select>
        </label>
        {d.breached_mode !== 'off' && (
          <label className="block text-sm">{t('passwordPolicy.breached_endpoint')}
            <input className="input mt-1 w-full" dir="ltr" type="url" data-testid="password-policy-breached-endpoint" value={d.breached_endpoint}
              onChange={(e) => patch({ breached_endpoint: e.target.value })} />
            <span className="mt-1 block text-xs text-mute">{t('passwordPolicy.breached_note')}</span>
          </label>
        )}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('passwordPolicy.forced')}</legend>
        {check('password-policy-force-first', t('passwordPolicy.force_first'), d.force_change_first_login, (v) => patch({ force_change_first_login: v }))}
        {check('password-policy-force-reset', t('passwordPolicy.force_admin_reset'), d.force_change_admin_reset, (v) => patch({ force_change_admin_reset: v }))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('passwordPolicy.expiry')}</legend>
        {check('password-policy-expiry', t('passwordPolicy.expiry_on'), d.expiry, (v) => patch({ expiry: v }))}
        {d.expiry && (
          <label className="block text-sm">{t('passwordPolicy.expiry_days')}
            <input className="input mt-1 w-full" dir="ltr" type="number" min={1} max={3650} data-testid="password-policy-expiry-days" value={d.expiry_days} onChange={(e) => patch({ expiry_days: Number(e.target.value) })} />
          </label>
        )}
        <p className="text-xs text-mute">{d.expiry ? t('passwordPolicy.expiry_note') : t('passwordPolicy.expiry_never')}</p>
      </fieldset>
      <p className="text-xs text-mute" data-testid="password-policy-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('secpages.never')}
      </p>
      {Object.keys(errs).map((p) => <p key={p} role="alert" className="text-xs text-lateInk" data-testid={`pp-err${p.replace(/\//g, '-')}`}>{p}: {errs[p]}</p>)}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      <button className="btn btn-accent" data-testid="password-policy-save" disabled={!dirty || rangeBad} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="password-policy-dialog" title={t('passwordPolicy.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute">{t('passwordPolicy.confirm_note')}</p>
        </FormDialog>
      )}
      <PasswordExemptions />
    </section>
  );
}

/** Documented exceptions: grant/revoke one user's exemption, with a reason; audited on the server. */
function PasswordExemptions() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const list = usePasswordPolicyExemptions();
  const users = useUsers({ q: '', status: '', role_id: '' });
  const grant = useGrantPasswordExemption();
  const revoke = useRevokePasswordExemption();
  const [userId, setUserId] = useState('');
  const [scopes, setScopes] = useState<PasswordExemptionScope[]>([]);
  const [until, setUntil] = useState('');
  const [grantOpen, setGrantOpen] = useState(false);
  const [revokeUser, setRevokeUser] = useState<string | null>(null);
  const ar = i18n.language === 'ar';
  const toggleScope = (s: PasswordExemptionScope, on: boolean) =>
    setScopes(on ? [...scopes, s] : scopes.filter((x) => x !== s));
  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="password-policy-exemptions">
      <h3 className="font-semibold">{t('passwordPolicy.exemptions')}</h3>
      <p className="text-sm text-mute">{t('passwordPolicy.exemptions_note')}</p>
      {(list.data?.items ?? []).length === 0
        ? <p className="text-sm text-mute" data-testid="password-exemptions-none">{t('passwordPolicy.exemptions_none')}</p>
        : (
          <ul className="space-y-2">
            {list.data!.items.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 rounded-md bg-card2 p-2 text-sm" data-testid={`password-exemption-${e.user.id}`}>
                <b>{e.user.display_name}</b>
                <span className="text-mute">{e.scopes.map((s) => t(`passwordPolicy.scope_${s}`)).join(' · ')}</span>
                <span className="text-mute">{e.reason}</span>
                {e.expires_at && <span className="text-mute">{fmtDateTime(e.expires_at, ar ? 'ar' : 'en')}</span>}
                <button className="btn ms-auto" data-testid={`password-exemption-revoke-${e.user.id}`} onClick={() => setRevokeUser(e.user.id)}>
                  {t('passwordPolicy.exemption_revoke')}
                </button>
              </li>
            ))}
          </ul>
        )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">{t('passwordPolicy.exemption_user')}
          <select className="input mt-1 w-full" data-testid="password-exemption-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="" />
            {(users.data?.items ?? []).map((u) => (
              <option key={u.id} value={u.id}>{u.display_name}{u.employee_id ? ` (${u.employee_id})` : ''}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm">{t('passwordPolicy.exemption_until')}
          <input className="input mt-1 w-full" dir="ltr" type="date" data-testid="password-exemption-until" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('passwordPolicy.exemption_scopes')}</legend>
        {SCOPES.map((s) => (
          <label key={s} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`password-exemption-scope-${s}`} checked={scopes.includes(s)}
              onChange={(e) => toggleScope(s, e.target.checked)} />{t(`passwordPolicy.scope_${s}`)}
          </label>
        ))}
      </fieldset>
      <button className="btn" data-testid="password-exemption-grant" disabled={!userId || scopes.length === 0} onClick={() => setGrantOpen(true)}>
        {t('passwordPolicy.exemption_grant')}
      </button>
      {grantOpen && (
        <FormDialog open onClose={() => setGrantOpen(false)} testid="password-exemption-dialog" title={t('passwordPolicy.exemptions')}
          busy={grant.isPending} error={grant.isError ? errText(grant.error, t) : null}
          onSubmit={(reason) => grant.mutate(
            { user_id: userId, scopes, reason, expires_at: until ? new Date(`${until}T23:59:59`).toISOString() : null },
            { onSuccess: () => { toast(t('passwordPolicy.exemption_granted')); setGrantOpen(false); setScopes([]); setUserId(''); setUntil(''); } },
          )}>
          <p className="text-sm text-mute">{t('passwordPolicy.exemptions_note')}</p>
        </FormDialog>
      )}
      {revokeUser && (
        <FormDialog open onClose={() => setRevokeUser(null)} testid="password-exemption-revoke-dialog" title={t('passwordPolicy.exemptions')}
          busy={revoke.isPending} error={revoke.isError ? errText(revoke.error, t) : null}
          onSubmit={(reason) => revoke.mutate({ user_id: revokeUser, reason },
            { onSuccess: () => { toast(t('passwordPolicy.exemption_revoked')); setRevokeUser(null); } })}>
          <p className="text-sm text-mute">{t('passwordPolicy.exemption_revoke')}</p>
        </FormDialog>
      )}
    </div>
  );
}
