import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSecurityAuditLog, useSecurityHttp, useSetSecurityHttp } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type CorsEnvDraft = { origins: string; methods: string[]; allowed: string; exposed: string; credentials: boolean; maxAge: string };
type ExceptionDraft = { id: string; target: string; value: string; path_prefix: string; reason: string; expires_at: string };
type Draft = {
  origins: string; permissions: string; coop: string; coep: string; corp: string;
  maxAge: string; credentials: boolean; logSource: 'all' | 'audit' | 'security'; logPageSize: string;
  guard: boolean; guardHttpsCors: boolean; guardCookie: boolean; guardBase: boolean; guardHeaders: boolean;
  exceptions: ExceptionDraft[];
  corsEnv: Record<'production' | 'staging' | 'development', CorsEnvDraft>;
  guardExceptionOn: boolean; guardExceptionReason: string; guardExceptionExpires: string;
  logAlertSeverity: string; logAlerts: boolean; logExportStepUp: boolean;
};

export const PERMISSION_FEATURES = [
  'accelerometer', 'ambient-light-sensor', 'autoplay', 'battery', 'camera', 'clipboard-read',
  'clipboard-write', 'display-capture', 'encrypted-media', 'fullscreen', 'gamepad', 'geolocation',
  'gyroscope', 'hid', 'idle-detection', 'local-fonts', 'magnetometer', 'microphone', 'midi',
  'payment', 'picture-in-picture', 'publickey-credentials-get', 'screen-wake-lock', 'serial',
  'speaker-selection', 'storage-access', 'usb', 'web-share', 'window-management', 'xr-spatial-tracking',
] as const;
const CORS_ENVS = ['production', 'staging', 'development'] as const;
const CORS_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'];
const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];

/** One feature's switch state inside a Permissions-Policy string. */
export function featureMode(pp: string, feature: string): { mode: 'none' | 'self' | 'all' | 'origins'; origins: string } {
  const m = pp.match(new RegExp(`(?:^|,)\\s*${feature}=([^,]+)`));
  if (!m) return { mode: 'none', origins: '' };
  const v = (m[1] ?? '').trim();
  if (v === '*') return { mode: 'all', origins: '' };
  if (v === '(self)') return { mode: 'self', origins: '' };
  if (v === '()' || v === '') return { mode: 'none', origins: '' };
  const origins = [...v.matchAll(/"([^"]+)"/g)].map((x) => x[1]).join(' ');
  return { mode: 'origins', origins };
}

/** The Permissions-Policy string with one feature switched; other features keep their values. */
export function withFeature(pp: string, feature: string, mode: string, origins: string): string {
  const rendered = mode === 'all' ? '*' : mode === 'self' ? '(self)' : mode === 'origins'
    ? `(self ${origins.split(/\s+/).filter(Boolean).map((o) => `"${o}"`).join(' ')})` : '()';
  const parts = pp.split(',').map((x) => x.trim()).filter(Boolean)
    .filter((x) => !x.startsWith(`${feature}=`));
  parts.push(`${feature}=${rendered}`);
  return parts.join(', ');
}

const COOP = ['same-origin', 'same-origin-allow-popups', 'unsafe-none', 'off'];
const COEP = ['require-corp', 'credentialless', 'unsafe-none', 'off'];
const CORP = ['same-origin', 'same-site', 'cross-origin', 'off'];

/**
 * Settings, Security, Headers, CORS and production guard (SEC27-05..08, migration 202701020101): one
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
  const envDraft = (e: typeof cur.cors_environments.production): CorsEnvDraft => ({
    origins: e.origins.join('\n'), methods: [...e.methods],
    allowed: e.allowed_headers.join(', '), exposed: e.exposed_headers.join(', '),
    credentials: e.credentials, maxAge: String(e.max_age_seconds),
  });
  const base: Draft = {
    origins: cur.cors_origins.join('\n'), permissions: cur.permissions_policy,
    coop: cur.coop, coep: cur.coep, corp: cur.corp,
    maxAge: String(cur.cors_max_age_seconds), credentials: cur.cors_allow_credentials,
    logSource: cur.security_log_default_source, logPageSize: String(cur.security_log_page_size),
    guard: cur.production_guard_enabled, guardHttpsCors: cur.guard_require_https_cors,
    guardCookie: cur.guard_require_secure_cookie, guardBase: cur.guard_require_https_base_url,
    guardHeaders: cur.guard_forbid_weak_headers,
    exceptions: cur.header_exceptions.map((e) => ({ ...e })),
    corsEnv: {
      production: envDraft(cur.cors_environments.production),
      staging: envDraft(cur.cors_environments.staging),
      development: envDraft(cur.cors_environments.development),
    },
    guardExceptionOn: cur.guard_exception !== null,
    guardExceptionReason: cur.guard_exception?.reason ?? '',
    guardExceptionExpires: cur.guard_exception?.expires_at ?? '',
    logAlertSeverity: cur.security_log_alert_min_severity,
    logAlerts: cur.security_log_alerts_enabled,
    logExportStepUp: cur.security_log_export_requires_step_up,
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
        {v.permissions.trim().toLowerCase() !== 'off' && (
          <div data-testid="sechttp-features">
            <h3 className="text-sm font-semibold">{t('sechttp.features')}</h3>
            <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {PERMISSION_FEATURES.map((f) => {
                const fm = featureMode(v.permissions, f);
                return (
                  <div key={f} className="flex items-center gap-2">
                    <span className="min-w-36 font-mono text-xs" dir="ltr">{f}</span>
                    <select className="input w-full" data-testid={`sechttp-feature-${f}`} value={fm.mode} disabled={ro}
                      aria-label={f}
                      onChange={(e) => setDraft({ ...v, permissions: withFeature(v.permissions, f, e.target.value, fm.origins) })}>
                      <option value="none">{t('sechttp.feature_none')}</option>
                      <option value="self">{t('sechttp.feature_self')}</option>
                      <option value="all">{t('sechttp.feature_all')}</option>
                      <option value="origins">{t('sechttp.feature_origins')}</option>
                    </select>
                    {fm.mode === 'origins' && (
                      <input className="input w-full" data-testid={`sechttp-feature-${f}-origins`} value={fm.origins} disabled={ro}
                        placeholder={t('sechttp.feature_origins_ph')} dir="ltr"
                        onChange={(e) => setDraft({ ...v, permissions: withFeature(v.permissions, f, 'origins', e.target.value) })} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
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

      <fieldset className="space-y-3" data-testid="sechttp-section-exceptions">
        <legend className="font-semibold">{t('sechttp.exceptions')}</legend>
        <p className="text-xs text-mute">{t('sechttp.exceptions_note')}</p>
        {v.exceptions.length === 0 && <p className="text-xs text-mute">{t('sechttp.exceptions_empty')}</p>}
        {v.exceptions.map((e, i) => (
          <div key={i} className="grid gap-2 text-sm sm:grid-cols-3" data-testid={`sechttp-exception-${i}`}>
            {(['id', 'target', 'value', 'path_prefix', 'reason', 'expires_at'] as const).map((k) => (
              <label key={k} className="block">{t(`sechttp.exception_${k === 'path_prefix' ? 'path' : k === 'expires_at' ? 'expires' : k}`)}
                {k === 'target' ? (
                  <select className="input mt-1 w-full" data-testid={`sechttp-exception-${i}-target`} value={e.target} disabled={ro}
                    onChange={(ev) => setDraft({ ...v, exceptions: v.exceptions.map((x, j) => j === i ? { ...x, target: ev.target.value } : x) })}>
                    {[...PERMISSION_FEATURES, 'coop', 'coep', 'corp'].map((target) => <option key={target} value={target}>{target}</option>)}
                  </select>
                ) : (
                  <input className="input mt-1 w-full" data-testid={`sechttp-exception-${i}-${k}`} value={e[k]} disabled={ro}
                    type={k === 'expires_at' ? 'datetime-local' : 'text'} dir={k === 'reason' ? undefined : 'ltr'}
                    onChange={(ev) => setDraft({ ...v, exceptions: v.exceptions.map((x, j) => j === i ? { ...x, [k]: ev.target.value } : x) })} />
                )}
              </label>
            ))}
            {!ro && (
              <button type="button" className="btn" data-testid={`sechttp-exception-${i}-remove`}
                onClick={() => setDraft({ ...v, exceptions: v.exceptions.filter((_x, j) => j !== i) })}>{t('sechttp.exception_remove')}</button>
            )}
          </div>
        ))}
        {!ro && v.exceptions.length < 20 && (
          <button type="button" className="btn" data-testid="sechttp-exception-add"
            onClick={() => setDraft({ ...v, exceptions: [...v.exceptions, { id: `exception-${v.exceptions.length + 1}`, target: 'camera', value: 'self', path_prefix: '/', reason: '', expires_at: '' }] })}>
            {t('sechttp.exception_add')}
          </button>
        )}
      </fieldset>

      <fieldset className="space-y-3" data-testid="sechttp-section-cors-env">
        <legend className="font-semibold">{t('sechttp.cors_env')}</legend>
        <p className="text-xs text-mute">{t('sechttp.cors_env_note', { env: t(`sechttp.env_${cur.environment.cors_environment}`) })}</p>
        {CORS_ENVS.map((env) => {
          const c = v.corsEnv[env];
          const setEnv = (patch: Partial<CorsEnvDraft>) => setDraft({ ...v, corsEnv: { ...v.corsEnv, [env]: { ...c, ...patch } } });
          return (
            <div key={env} className="space-y-2 rounded border border-line p-3" data-testid={`sechttp-cors-${env}`}>
              <h3 className="text-sm font-semibold">{t(`sechttp.env_${env}`)}</h3>
              <label className="block text-sm">{t('sechttp.cors_origins')}
                <textarea className="input mt-1 w-full" rows={2} data-testid={`sechttp-cors-${env}-origins`} value={c.origins} disabled={ro} dir="ltr"
                  onChange={(e) => setEnv({ origins: e.target.value })} />
              </label>
              <div className="flex flex-wrap gap-3 text-sm">
                <span>{t('sechttp.cors_methods')}</span>
                {CORS_METHODS.map((m) => (
                  <label key={m} className="flex items-center gap-1">
                    <input type="checkbox" data-testid={`sechttp-cors-${env}-method-${m}`} checked={c.methods.includes(m)} disabled={ro}
                      onChange={(e) => setEnv({ methods: e.target.checked ? [...c.methods, m] : c.methods.filter((x) => x !== m) })} />
                    <span dir="ltr">{m}</span>
                  </label>
                ))}
              </div>
              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <label className="block">{t('sechttp.cors_allowed_headers')}
                  <input className="input mt-1 w-full" data-testid={`sechttp-cors-${env}-allowed`} value={c.allowed} disabled={ro} dir="ltr"
                    onChange={(e) => setEnv({ allowed: e.target.value })} />
                </label>
                <label className="block">{t('sechttp.cors_exposed_headers')}
                  <input className="input mt-1 w-full" data-testid={`sechttp-cors-${env}-exposed`} value={c.exposed} disabled={ro} dir="ltr"
                    onChange={(e) => setEnv({ exposed: e.target.value })} />
                </label>
                <label className="block">{t('sechttp.cors_max_age')}
                  <input className="input mt-1 w-full" type="number" min={0} max={86400} data-testid={`sechttp-cors-${env}-max-age`} value={c.maxAge} disabled={ro}
                    onChange={(e) => setEnv({ maxAge: e.target.value })} />
                </label>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" data-testid={`sechttp-cors-${env}-credentials`} checked={c.credentials} disabled={ro}
                    onChange={(e) => setEnv({ credentials: e.target.checked })} />
                  <span>{t('sechttp.cors_credentials')}</span>
                </label>
              </div>
            </div>
          );
        })}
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
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <label className="block">{t('sechttp.log_alert_severity')}
            <select className="input mt-1 w-full" data-testid="sechttp-log-alert-severity" value={v.logAlertSeverity} disabled={ro}
              onChange={(e) => setDraft({ ...v, logAlertSeverity: e.target.value })}>
              {SEVERITIES.map((sev) => <option key={sev} value={sev}>{sev}</option>)}
            </select>
          </label>
          {check('logAlerts', 'sechttp.log_alerts')}
          {check('logExportStepUp', 'sechttp.log_export_stepup')}
        </div>
        <p className="text-sm"><a className="underline" href="/admin/logs/unified" data-testid="sechttp-open-unified">{t('sechttp.log_open_unified')}</a></p>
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
        {cur.environment.weak_secrets.length > 0 && (
          <p className="text-sm" data-testid="sechttp-weak-secrets">{t('sechttp.weak_secrets', { names: cur.environment.weak_secrets.join(', ') })}</p>
        )}
        {cur.environment.debug_switches.length > 0 && (
          <p className="text-sm" data-testid="sechttp-debug-switches">{t('sechttp.debug_switches', { names: cur.environment.debug_switches.join(', ') })}</p>
        )}
        <div className="space-y-2" data-testid="sechttp-guard-exception">
          <h3 className="text-sm font-semibold">{t('sechttp.guard_exception')}</h3>
          <p className="text-xs text-mute">{t('sechttp.guard_exception_note')}</p>
          {check('guardExceptionOn', 'sechttp.guard_exception_on')}
          {v.guardExceptionOn && (
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <label className="block">{t('sechttp.guard_exception_reason')}
                <input className="input mt-1 w-full" data-testid="sechttp-guard-exception-reason" value={v.guardExceptionReason} disabled={ro}
                  onChange={(e) => setDraft({ ...v, guardExceptionReason: e.target.value })} />
              </label>
              <label className="block">{t('sechttp.guard_exception_expires')}
                <input className="input mt-1 w-full" type="datetime-local" data-testid="sechttp-guard-exception-expires" value={v.guardExceptionExpires.slice(0, 16)} disabled={ro}
                  onChange={(e) => setDraft({ ...v, guardExceptionExpires: e.target.value })} />
              </label>
            </div>
          )}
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
            permissions_policy: v.permissions.trim(), coop: v.coop as typeof cur.coop, coep: v.coep as typeof cur.coep, corp: v.corp as typeof cur.corp,
            cors_max_age_seconds: Number(v.maxAge), cors_allow_credentials: v.credentials,
            security_log_default_source: v.logSource, security_log_page_size: Number(v.logPageSize),
            production_guard_enabled: v.guard, guard_require_https_cors: v.guardHttpsCors,
            guard_require_secure_cookie: v.guardCookie, guard_require_https_base_url: v.guardBase,
            guard_forbid_weak_headers: v.guardHeaders,
            header_exceptions: v.exceptions.map((e) => ({ ...e, expires_at: new Date(e.expires_at).toISOString() })),
            cors_environments: Object.fromEntries(CORS_ENVS.map((env) => [env, {
              origins: v.corsEnv[env].origins.split(/[\n,]/).map((x) => x.trim()).filter(Boolean),
              methods: v.corsEnv[env].methods as ('GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD')[],
              allowed_headers: v.corsEnv[env].allowed.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
              exposed_headers: v.corsEnv[env].exposed.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
              credentials: v.corsEnv[env].credentials,
              max_age_seconds: Number(v.corsEnv[env].maxAge),
            }])) as typeof cur.cors_environments,
            guard_exception: v.guardExceptionOn
              ? { reason: v.guardExceptionReason.trim(), expires_at: new Date(v.guardExceptionExpires).toISOString() }
              : null,
            security_log_alert_min_severity: v.logAlertSeverity as typeof cur.security_log_alert_min_severity,
            security_log_alerts_enabled: v.logAlerts,
            security_log_export_requires_step_up: v.logExportStepUp,
          }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="sechttp-confirm">{t('sechttp.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
