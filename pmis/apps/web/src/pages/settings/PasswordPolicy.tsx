import { ShieldCheck } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { usePasswordPolicy, useSetPasswordPolicy, type PasswordPolicyDoc } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { fmtDateTime } from '@/lib/time';

interface Draft { min_length: number; max_length: number; require_uppercase: boolean; require_lowercase: boolean; require_digit: boolean; require_symbol: boolean; expiry: boolean; expiry_days: number }

/**
 * Settings, Security, Password policy (migration 9638, audit gap #14): the rules a new password must meet — minimum and
 * maximum length, the complexity classes, and expiry in days (off = never). System Admin only; saving needs a reason and
 * step-up. The change is audited and applies at once to every new password: a password change, a reset, and a temporary
 * password set by an admin. Passwords set before a change keep working until they are changed or expire.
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
  const base: Draft = { min_length: cur.min_length, max_length: cur.max_length, require_uppercase: cur.require_uppercase, require_lowercase: cur.require_lowercase, require_digit: cur.require_digit, require_symbol: cur.require_symbol, expiry: cur.expiry_days !== null, expiry_days: cur.expiry_days ?? 90 };
  const d = draft ?? base;
  const patch = (p: Partial<Draft>) => setDraft({ ...d, ...p });
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const rangeBad = d.max_length <= d.min_length;
  const errs = fieldErrors(set.error);
  const save = (reason: string, done?: (ok: boolean) => void) =>
    set.mutate({ version: cur.version, reason, min_length: d.min_length, max_length: d.max_length, require_uppercase: d.require_uppercase, require_lowercase: d.require_lowercase, require_digit: d.require_digit, require_symbol: d.require_symbol, expiry_days: d.expiry ? d.expiry_days : null }, {
      onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); },
      onError: () => done?.(false),
    });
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
      </div>
      {rangeBad && <p role="alert" className="text-xs text-lateInk" data-testid="password-policy-range-error">{t('passwordPolicy.invalid_range')}</p>}
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('passwordPolicy.complexity')}</legend>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="password-policy-uppercase" checked={d.require_uppercase} onChange={(e) => patch({ require_uppercase: e.target.checked })} />{t('passwordPolicy.require_uppercase')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="password-policy-lowercase" checked={d.require_lowercase} onChange={(e) => patch({ require_lowercase: e.target.checked })} />{t('passwordPolicy.require_lowercase')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="password-policy-digit" checked={d.require_digit} onChange={(e) => patch({ require_digit: e.target.checked })} />{t('passwordPolicy.require_digit')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="password-policy-symbol" checked={d.require_symbol} onChange={(e) => patch({ require_symbol: e.target.checked })} />{t('passwordPolicy.require_symbol')}</label>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('passwordPolicy.expiry')}</legend>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="password-policy-expiry" checked={d.expiry} onChange={(e) => patch({ expiry: e.target.checked })} />{t('passwordPolicy.expiry_on')}</label>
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
    </section>
  );
}
