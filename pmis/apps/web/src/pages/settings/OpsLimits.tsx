import { Gauge } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOpsLimits, useSetOpsLimits } from '@/api/settings';
import type { OpsLimitItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const GROUPS = ['sessions', 'rows', 'exports', 'media', 'rates', 'registers'] as const;
const BOOL_KEYS = new Set(['session.cookie_secure_required','session.cookie_http_only','session.cookie_host_prefix','session.cookie_partitioned','session.cookie_clear_legacy','session.remember_enabled','session.remember_default','session.remember_require_mfa','session.remember_persistent_cookie','session.concurrent_count_remembered','session.binding_update_on_stepup','session.privilege_clear_stepup','session.privilege_include_grants','session.policy_apply_existing','session.audit_create','session.audit_end','session.audit_binding','session.audit_privilege','session.audit_limit']);
const LOCKED_KEYS = new Set(['session.cookie_http_only','session.cookie_domain_mode','session.audit_create','session.audit_end']);
const MODE_OPTIONS: Record<string, string[]> = {
  'session.cookie_same_site': ['opt_strict','opt_lax','opt_none'],
  'session.cookie_path_mode': ['opt_path_root','opt_path_api'],
  'session.cookie_domain_mode': ['opt_host_only'],
  'session.cookie_priority': ['opt_low','opt_medium','opt_high'],
  'session.cookie_max_age_mode': ['opt_max_absolute','opt_max_idle','opt_max_shorter','opt_max_browser'],
  'session.concurrent_action': ['opt_evict_oldest','opt_reject_new','opt_revoke_others'],
  'session.binding_mode': ['opt_off','opt_monitor','opt_enforce'],
  'session.binding_ip_mode': ['opt_off','opt_ip_exact','opt_ip_subnet'],
  'session.binding_fingerprint_mode': ['opt_off','opt_fp_ua','opt_fp_full'],
  'session.binding_mismatch_action': ['opt_revoke','opt_step_up','opt_audit_only'],
  'session.privilege_revoke_mode': ['opt_keep','opt_others','opt_all'],
  'session.audit_detail_level': ['opt_basic','opt_full'],
};
const id = (key: string): string => key.replace(/\./g, '_');

/**
 * Settings, Security, Limits (migration 0402, contract 0.15.312): the numbers that used to sit in the code, in three groups. Everyone reads them; only a System Admin
 * changes them, with a reason and a step-up, and the change is audited. Every default is the number the system used before. A field that equals its default is
 * not stored, so "back to default" is just typing the default (or the button beside the field).
 */
export function OpsLimits() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useOpsLimits(), set = useSetOpsLimits();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="oplimits-loading" />;
  const cur = q.data;
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const text = (i: OpsLimitItem): string => draft[i.key] ?? String(i.value);
  const num = (i: OpsLimitItem): number | null => { const s = text(i).trim(); return /^\d+$/.test(s) ? Number(s) : null; };
  const bad = (i: OpsLimitItem): boolean => { const n = num(i); return n === null || n < i.min || n > i.max; };
  const get = (k: string): OpsLimitItem => cur.items.find((i) => i.key === k)!;
  const has = (k: string): boolean => cur.items.some((i) => i.key === k);
  const val = (k: string): number => (has(k) ? num(get(k)) ?? get(k).default : 0);
  const sessionBad = !bad(get('session.idle_hours')) && !bad(get('session.absolute_hours')) && num(get('session.absolute_hours'))! < num(get('session.idle_hours'))!;
  const policyBad = has('session.remember_absolute_hours') && (
    val('session.remember_absolute_hours') < val('session.remember_idle_hours')
    || (val('session.cookie_partitioned') === 1 && val('session.cookie_same_site') !== 2)
    || (val('session.cookie_host_prefix') === 1 && val('session.cookie_path_mode') !== 0)
    || (val('session.remember_default') === 1 && val('session.remember_enabled') !== 1)
    || (val('session.binding_mode') === 2 && val('session.binding_ip_mode') === 0 && val('session.binding_fingerprint_mode') === 0)
    || (val('session.max_per_user') > 0 && val('session.max_per_device') > val('session.max_per_user')));
  const dirty = cur.items.some((i) => num(i) !== i.value);
  const invalid = cur.items.some(bad) || sessionBad || policyBad;
  const values = (): Record<string, number> => Object.fromEntries(cur.items.filter((i) => num(i) !== i.default).map((i) => [i.key, num(i)!]));
  const changed = Object.keys(values()).length;
  const unit = (i: OpsLimitItem): string => t(`oplimits.unit_${i.unit}`);
  return (
    <section className="card space-y-5 p-4" data-testid="page-ops-limits">
      {/* Decision 11: edited limits that were not saved are asked about before the user leaves (Save asks for the reason) */}
      <UnsavedGuard scope="settings" dirty={dirty && !invalid && !ro} needsReason label={t('oplimits.title')}
        onSave={(reason) => new Promise<boolean>((res) => {
          set.mutate({ version: cur.version, values: values(), reason }, { onSuccess: () => { setDraft({}); res(true); }, onError: () => res(false) });
        })} />
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Gauge size={16} aria-hidden />{t('oplimits.title')}</h2>
        <p className="text-sm text-mute">{t('oplimits.note')}</p>
        <p className="mt-2 flex flex-wrap gap-3 text-sm">
          <Link className="font-semibold text-link hover:underline" to="/profile#sessions" data-testid="oplimits-link-my-sessions">{t('oplimits.link_my_sessions')}</Link>
          <Link className="font-semibold text-link hover:underline" to="/admin/logs/online" data-testid="oplimits-link-online">{t('oplimits.link_online')}</Link>
          <Link className="font-semibold text-link hover:underline" to="/admin/security-log" data-testid="oplimits-link-security-log">{t('oplimits.link_security_log')}</Link>
        </p>
      </div>
      {GROUPS.map((g) => (
        <fieldset key={g} className="space-y-3" data-testid={`oplimits-group-${g}`}>
          <legend className="mb-1 text-sm font-semibold">{t(`oplimits.group_${g}`)}</legend>
          {cur.items.filter((i) => i.group === g).map((i) => {
            const isCustom = num(i) !== i.default;
            return (
              <div key={i.key} className="grid gap-1 sm:grid-cols-[minmax(0,18rem)_1fr] sm:items-start sm:gap-4">
                <label htmlFor={`oplimits-${id(i.key)}`} className="text-sm font-medium">
                  <Tip text={t(`oplimits.${id(i.key)}_hint`)}><span className="cursor-help border-b border-dotted border-mute">{t(`oplimits.${id(i.key)}`)}</span></Tip>
                  {isCustom && <span className="chip ms-2 bg-state-locked-bg text-state-locked-fg" data-testid={`oplimits-${id(i.key)}-custom`}>{t('oplimits.custom')}</span>}
                </label>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {BOOL_KEYS.has(i.key) || MODE_OPTIONS[i.key] ? (
                      <select id={`oplimits-${id(i.key)}`} className="input w-64" data-testid={`oplimits-${id(i.key)}`}
                        value={text(i)} disabled={ro || LOCKED_KEYS.has(i.key)} aria-invalid={bad(i)}
                        onChange={(e) => setDraft({ ...draft, [i.key]: e.target.value })}>
                        {(BOOL_KEYS.has(i.key) ? ['opt_off','opt_on'] : MODE_OPTIONS[i.key]!).map((o, v) => <option key={o} value={v}>{t(`oplimits.${o}`)}</option>)}
                      </select>
                    ) : (
                      <>
                        <input id={`oplimits-${id(i.key)}`} type="text" inputMode="numeric" dir="ltr" className="input w-32 text-end" data-testid={`oplimits-${id(i.key)}`}
                          value={text(i)} disabled={ro || LOCKED_KEYS.has(i.key)} aria-invalid={bad(i)} onChange={(e) => setDraft({ ...draft, [i.key]: e.target.value })} />
                        <span className="text-sm text-mute">{unit(i)}</span>
                      </>
                    )}
                    {LOCKED_KEYS.has(i.key) && <span className="chip bg-state-locked-bg text-state-locked-fg" data-testid={`oplimits-${id(i.key)}-locked`}>{t('oplimits.locked')}</span>}
                    {!ro && isCustom && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`oplimits-${id(i.key)}-reset`} onClick={() => setDraft({ ...draft, [i.key]: String(i.default) })}>{t('oplimits.reset')}</button>}
                  </div>
                  <p className="text-xs text-mute">{t(`oplimits.${id(i.key)}_hint`)} {t('oplimits.default', { value: i.default, unit: unit(i) })}. {t('oplimits.range', { min: i.min, max: i.max })}.</p>
                  {bad(i) && <p className="text-xs text-danger" role="alert" data-testid={`oplimits-${id(i.key)}-error`}>{t('oplimits.bad_value', { min: i.min, max: i.max })}</p>}
                </div>
              </div>
            );
          })}
        </fieldset>
      ))}
      {sessionBad && <p className="text-sm text-danger" role="alert" data-testid="oplimits-session-error">{t('oplimits.bad_session')}</p>}
      {policyBad && <p className="text-sm text-danger" role="alert" data-testid="oplimits-policy-error">{t('oplimits.bad_policy')}</p>}
      <p className="text-xs text-mute" data-testid="oplimits-updated">
        {cur.updated_by && cur.updated_at ? t('oplimits.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('oplimits.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="oplimits-readonly">{t('oplimits.readonly')}</p>
        : (
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-accent" data-testid="oplimits-save" disabled={!dirty || invalid} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <button className="btn" data-testid="oplimits-reset-all" onClick={() => setDraft(Object.fromEntries(cur.items.map((i) => [i.key, String(i.default)])))}>{t('oplimits.reset_all')}</button>
          </div>
        )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="oplimits-dialog" title={t('oplimits.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, values: values(), reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft({}); } })}>
          <p className="text-sm text-mute" data-testid="oplimits-confirm">{changed === 0 ? t('oplimits.confirm_default') : t('oplimits.confirm', { count: changed })}</p>
        </FormDialog>
      )}
    </section>
  );
}
