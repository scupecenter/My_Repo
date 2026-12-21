import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSecurityAuditLog, useSecurityHttp, useSetSecurityHttp } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type Draft = {
  origins: string; permissions: string; coop: string; coep: string; corp: string;
  maxAge: string; credentials: boolean; logSource: 'all' | 'audit' | 'security'; logPageSize: string;
  guard: boolean; guardHttpsCors: boolean; guardCookie: boolean; guardBase: boolean; guardHeaders: boolean;
};

const COOP = ['same-origin', 'same-origin-allow-popups', 'unsafe-none', 'off'];
const COEP = ['require-corp', 'credentialless', 'unsafe-none', 'off'];
const CORP = ['same-origin', 'same-site', 'cross-origin', 'off'];

/**
 * Settings, Security, Headers, CORS and production guard (SEC27-05..08, migration 9977): one
 * full screen for the browser security headers, the exact CORS origins (empty by default),
 * the unified security-log defaults with its latest entries, and the production guard
 * switches. Safe values are in force by default; the installer/environment values apply
 * until the screen is saved once. Everyone reads the state; only a System Admin changes it,
 * with a reason and a step-up, and the change is audited. A save applies at once.
 */
export function SecurityHttp() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSecurityHttp(), set = useSetSecurityHttp();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const cur = q.data;
  const log = useSecurityAuditLog(cur?.security_log_default_source ?? 'all', Math.min(cur?.security_log_page_size ?? 50, 10));
  if (!cur) return <QueryFallback queries={[q]} testid="sechttp-loading" />;
  const base: Draft = {
    origins: cur.cors_origins.join('\n'), permissions: cur.permissions_policy,
    coop: cur.coop, coep: cur.coep, corp: cur.corp,
    maxAge: String(cur.cors_max_age_seconds), credentials: cur.cors_allow_credentials,
    logSource: cur.security_log_default_source, logPageSize: String(cur.security_log_page_size),
    guard: cur.production_guard_enabled, guardHttpsCors: cur.guard_require_https_cors,
    guardCookie: cur.guard_require_secure_cookie, guardBase: cur.guard_require_https_base_url,
    guardHeaders: cur.guard_forbid_weak_headers,
  };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const yn = (b: boolean | null) => t(b === null ? 'sechttp.unknown' : b ? 'sechttp.yes' : 'sechttp.no');
  const select = (id: 'coop' | 'coep' | 'corp', label: string, choices: string[]) => (
    <label className="block">{t(label)}
      <select className="input mt-1 w-full" data-testid={`sechttp-${id}`} value={v[id]} disabled={ro}
        onChange={(e) => setDraft({ ...v, [id]: e.target.value })}>
        {choices.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    </label>
  );
  const check = (id: keyof Draft, label: string) => (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" data-testid={`sechttp-${id}`} checked={Boolean(v[id])} disabled={ro}
        onChange={(e) => setDraft({ ...v, [id]: e.target.checked })} />
      <span>{t(label)}</span>
    </label>
  );
  const entries = log.data?.items ?? [];
  return (
    <section className="card space-y-5 p-4" data-testid="page-security-http">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('sechttp.title')}</h2>
        <p className="text-sm text-mute">{t('sechttp.note')}</p>
        <p className="mt-1 text-xs text-mute" data-testid="sechttp-source">{t(cur.source === 'database' ? 'sechttp.source_database' : 'sechttp.source_environment')}</p>
      </div>
      {cur.notices.length > 0 && (
        <div role="status" className="rounded border border-line p-3 text-sm" data-testid="sechttp-notices">
          <ul className="ms-6 list-disc">
            {cur.notices.map((n) => <li key={n} data-testid={`sechttp-notice-${n}`}>{t(`sechttp.notice_${n}`)}</li>)}
          </ul>
        </div>
      )}

      <fieldset className="space-y-3" data-testid="sechttp-section-headers">
        <legend className="font-semibold">{t('sechttp.headers')}</legend>
        <label className="block text-sm">{t('sechttp.permissions_policy')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="sechttp-permissions" value={v.permissions} disabled={ro}
            onChange={(e) => setDraft({ ...v, permissions: e.target.value })} />
          <span className="block text-xs text-mute">{t('sechttp.permissions_policy_note')}</span>
        </label>
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          {select('coop', 'sechttp.coop', COOP)}
          {select('coep', 'sechttp.coep', COEP)}
          {select('corp', 'sechttp.corp', CORP)}
        </div>
      </fieldset>

      <fieldset className="space-y-3" data-testid="sechttp-section-cors">
        <legend className="font-semibold">{t('sechttp.cors')}</legend>
        <label className="block text-sm">{t('sechttp.cors_origins')}
          <textarea className="input mt-1 w-full" rows={3} data-testid="sechttp-origins" value={v.origins} disabled={ro}
            onChange={(e) => setDraft({ ...v, origins: e.target.value })} />
          <span className="block text-xs text-mute">{t('sechttp.cors_origins_note')}</span>
        </label>
        <div className="grid items-end gap-3 text-sm sm:grid-cols-2">
          <label className="block">{t('sechttp.cors_max_age')}
            <input className="input mt-1 w-full" type="number" min={0} max={86400} data-testid="sechttp-max-age" value={v.maxAge} disabled={ro}
              onChange={(e) => setDraft({ ...v, maxAge: e.target.value })} />
          </label>
          {check('credentials', 'sechttp.cors_credentials')}
        </div>
      </fieldset>

      <fieldset className="space-y-3" data-testid="sechttp-section-log">
        <legend className="font-semibold">{t('sechttp.log')}</legend>
        <p className="text-xs text-mute">{t('sechttp.log_note')}</p>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <label className="block">{t('sechttp.log_source')}
            <select className="input mt-1 w-full" data-testid="sechttp-log-source" value={v.logSource} disabled={ro}
              onChange={(e) => setDraft({ ...v, logSource: e.target.value as Draft['logSource'] })}>
              <option value="all">{t('sechttp.log_source_all')}</option>
              <option value="audit">{t('sechttp.log_source_audit')}</option>
              <option value="security">{t('sechttp.log_source_security')}</option>
            </select>
          </label>
          <label className="block">{t('sechttp.log_page_size')}
            <input className="input mt-1 w-full" type="number" min={1} max={200} data-testid="sechttp-log-page-size" value={v.logPageSize} disabled={ro}
              onChange={(e) => setDraft({ ...v, logPageSize: e.target.value })} />
          </label>
        </div>
        <div data-testid="sechttp-log-preview">
          <h3 className="text-sm font-semibold">{t('sechttp.log_preview')}</h3>
          {entries.length === 0
            ? <p className="text-xs text-mute">{t('sechttp.log_preview_empty')}</p>
            : (
              <table className="w-full text-start text-xs">
                <thead><tr>
                  <th className="text-start">{t('sechttp.log_col_source')}</th>
                  <th className="text-start">{t('sechttp.log_col_at')}</th>
                  <th className="text-start">{t('sechttp.log_col_what')}</th>
                </tr></thead>
                <tbody>
                  {entries.map((e, i) => (
                    <tr key={`${e.source}-${e.id}-${i}`} data-testid="sechttp-log-row">
                      <td>{e.source}</td>
                      <td>{fmtDateTime(e.at, ar ? 'ar' : 'en')}</td>
                      <td>{e.action ?? e.event ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      </fieldset>

      <fieldset className="space-y-3" data-testid="sechttp-section-guard">
        <legend className="font-semibold">{t('sechttp.guard')}</legend>
        <p className="text-xs text-mute">{t('sechttp.guard_note')}</p>
        <p className="text-xs text-mute" data-testid="sechttp-env">
          {t('sechttp.env', { env: cur.environment.node_env, cookie: yn(cur.environment.cookie_secure), base: yn(cur.environment.app_base_url_https) })}
        </p>
        {cur.guard_problems.length > 0 && (
          <div role="status" className="rounded border border-line p-3 text-sm" data-testid="sechttp-guard-problems">
            <p className="font-semibold">{t('sechttp.guard_problems')}</p>
            <ul className="ms-6 list-disc">{cur.guard_problems.map((p) => <li key={p}>{p}</li>)}</ul>
          </div>
        )}
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          {check('guard', 'sechttp.guard_enabled')}
          {check('guardHttpsCors', 'sechttp.guard_https_cors')}
          {check('guardCookie', 'sechttp.guard_secure_cookie')}
          {check('guardBase', 'sechttp.guard_https_base')}
          {check('guardHeaders', 'sechttp.guard_weak_headers')}
        </div>
      </fieldset>

      <p className="text-xs text-mute" data-testid="sechttp-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('sechttp.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="sechttp-readonly">{t('sechttp.readonly')}</p>
        : (
          <button className="btn btn-accent" data-testid="sechttp-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sechttp-dialog" title={t('sechttp.title')} busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({
            version: cur.version, reason,
            cors_origins: v.origins.split(/[\n,]/).map((x) => x.trim()).filter(Boolean),
            permissions_policy: v.permissions.trim(), coop: v.coop, coep: v.coep, corp: v.corp,
            cors_max_age_seconds: Number(v.maxAge), cors_allow_credentials: v.credentials,
            security_log_default_source: v.logSource, security_log_page_size: Number(v.logPageSize),
            production_guard_enabled: v.guard, guard_require_https_cors: v.guardHttpsCors,
            guard_require_secure_cookie: v.guardCookie, guard_require_https_base_url: v.guardBase,
            guard_forbid_weak_headers: v.guardHeaders,
          }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="sechttp-confirm">{t('sechttp.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
