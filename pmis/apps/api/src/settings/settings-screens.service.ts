import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { FieldError, ProblemException, problems } from '../common/problem';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { DbDoorService } from '../platform/db-door';
import { DUE_DATE_ESCALATION_DEFAULT, DUE_DATE_LABELS, inQuietHours, overdueAction, type DueDateEscalationPolicy } from '../jobs/due-date-escalation';
import { PLC_TELECOM_TEMPLATE } from '../pmo-path/plc-core';
import { splitSettingsBody as split } from './settings-system.service';
import { redactError, redactSecrets } from './redaction';
import { readCurrentKek, runSecurityPreflight, type PreflightReport } from './security-preflight';


/** One reminder source of the expiry radar setting (migration 4731): a switch and its lead times. */
export interface ReminderSource { enabled: boolean; lead_days: number[] }
/** The delegation/role/group end reminders: the source plus which end dates are watched. */
export interface DelegationEnds extends ReminderSource { roles: boolean; delegations: boolean; groups: boolean }

const DEFAULT_LEADS = [7, 14];

/** The stored value as the screen reads it: off and [7, 14] when absent or unreadable; the end-date toggles default on. */
function normSource(v: unknown): ReminderSource {
  const o = (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const leads = Array.isArray(o.lead_days)
    ? [...new Set(o.lead_days.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 365))].sort((a, b) => a - b)
    : [];
  return { enabled: o.enabled === true, lead_days: leads.length > 0 ? leads : [...DEFAULT_LEADS] };
}
function normDelegationEnds(v: unknown): DelegationEnds {
  const o = (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  return { ...normSource(v), roles: o.roles !== false, delegations: o.delegations !== false, groups: o.groups !== false };
}

/** Checks one reminder source of a save body (closed keys, 1 to 6 different lead times of 1 to 365 days); absent toggles keep the current value. */
function parseSource(name: string, v: unknown, toggles: string[], current: Record<string, boolean>, errs: FieldError[]): Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    errs.push({ path: `/${name}`, code: 'invalid', message: 'An object with enabled and lead_days.' });
    return {};
  }
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!['enabled', 'lead_days', ...toggles].includes(k)) errs.push({ path: `/${name}/${k}`, code: 'unknown_key', message: 'Unknown key.' });
  }
  if (typeof o.enabled !== 'boolean') errs.push({ path: `/${name}/enabled`, code: 'invalid', message: 'true or false.' });
  const leads = o.lead_days;
  if (!Array.isArray(leads) || leads.length < 1 || leads.length > 6) {
    errs.push({ path: `/${name}/lead_days`, code: 'invalid', message: 'From 1 to 6 lead times.' });
  } else {
    if (leads.some((d) => typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 365)) {
      errs.push({ path: `/${name}/lead_days`, code: 'out_of_range', message: 'Whole days from 1 to 365.' });
    }
    if (new Set(leads).size !== leads.length) errs.push({ path: `/${name}/lead_days`, code: 'duplicate', message: 'Each lead time once.' });
  }
  const out: Record<string, unknown> = {
    enabled: o.enabled === true,
    lead_days: Array.isArray(leads) ? [...(leads as number[])].sort((a, b) => a - b) : [],
  };
  for (const t of toggles) {
    if (o[t] !== undefined && typeof o[t] !== 'boolean') errs.push({ path: `/${name}/${t}`, code: 'invalid', message: 'true or false.' });
    out[t] = typeof o[t] === 'boolean' ? o[t] : current[t] !== false;
  }
  return out;
}

/**
 * Migration 0145 (contract 0.15.61): the system-settings screens the web served from mocks only. The database owns every rule (the readers and the doors
 * dlp_settings_json, admin_publish_dlp, idle_task_alert_json, admin_set_idle_task_alert, notification_policy_json, notification_catalogue_json and
 * admin_set_notification_policy): who may read or write (admin.settings, System Admin or an all-regions delegate), the closed schemas with field errors,
 * the cross-field rules, the versions, the step-up and the audit rows. The service only shapes the call and keeps the step-up method of the session.
 */
@Injectable()
export class SettingsScreensService implements OnModuleInit {
  private readonly logger = new Logger(SettingsScreensService.name);
  constructor(private readonly db: DbService, private readonly dbDoor: DbDoorService, private readonly stepUp: StepUpService, private readonly access: AccessService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** SET-05 (decision 806): security preflight at startup. Metadata only,
   * strictly redacted; a failure is logged loudly, never with material. */
  async onModuleInit(): Promise<void> {
    try {
      const report = await this.runPreflight();
      const line = `security preflight ${report.ok ? 'PASS' : 'FAIL'}: ${report.checks.map((c) => `${c.name}=${c.status}`).join(' ')}`;
      if (report.ok) this.logger.log(line); else this.logger.warn(line);
    } catch (e) {
      this.logger.warn(`security preflight could not run: ${redactError(e)}`);
    }
  }

  private async kekConfig(): Promise<{ provider: string; path: string; name: string }> {
    const rows = await this.dbDoor.queryRows<{ j: unknown }[]>(
      Prisma.sql`SELECT value AS j FROM settings WHERE key = 'trust.kek_provider'`).catch(() => []);
    const v = (rows[0]?.j ?? {}) as Record<string, unknown>;
    return {
      provider: typeof v.provider === 'string' ? v.provider : 'local-file',
      path: typeof v.path === 'string' && v.path ? v.path : '/etc/pmis/trust-kek.json',
      name: typeof v.name === 'string' && v.name ? v.name : 'trust-kek',
    };
  }

  private async runPreflight(): Promise<PreflightReport> {
    const cfg = await this.kekConfig();
    const kekPath = cfg.provider === 'local-file' ? cfg.path
      : cfg.provider === 'docker-secret' ? `/run/secrets/${cfg.name}`
      : cfg.provider === 'systemd-credential' && this.config.credentialsDirectory
        ? `${this.config.credentialsDirectory}/${cfg.name}` : null;
    return runSecurityPreflight({
      kekPath,
      loadKek: () => (kekPath ? readCurrentKek(kekPath) : null),
      externalKek: cfg.provider === 'vault-transit',
      trustBundle: async () => {
        let envelopes = 0; let unreadable = 0;
        for (const kind of ['key_provider', 'verifiable_credential', 'excel_signing', 'vendor_keys']) {
          const rows = await this.dbDoor.queryRows<{ j: string | null }[]>(
            Prisma.sql`SELECT trust_secret_read(${kind}::text) AS j`).catch(() => null);
          if (!rows) continue;
          const enc = rows[0]?.j;
          if (!enc) continue;
          envelopes += 1;
          if (!/^(v2:|v3:)/.test(enc)) unreadable += 1;
        }
        return { envelopes, unreadable };
      },
    });
  }

  /** GET /settings/security/preflight (SET-05 manager request): view
   * permission only, metadata report, audited without any material. */
  async securityPreflight(): Promise<unknown> {
    await this.access.requireSecuritySettingsView();
    const report = await this.runPreflight();
    await this.dbDoor.queryRows(Prisma.sql`SELECT log_audit_write('security_preflight'::text, 'settings'::text, 'kek'::text, NULL, ${JSON.stringify(redactSecrets(report))}::jsonb, 'SET-05 preflight'::text) AS j`).catch(() => []);
    return redactSecrets(report);
  }

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return r[0]!.j;
  }

  /** A door that may ask for a step-up: the database decides when (the notification policy); the session decides how (password or password and code). */
  private async withStepUp<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT ssa_call`;
    try {
      const r = await this.one<T>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT ssa_call`;
      return r;
    } catch (e) {
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT ssa_call`;
      if (p.code === 'step_up_required') await this.stepUp.require(auth);
      throw p;
    }
  }

  // ------------------------------------------------------------------ DLP
  /** GET /settings/dlp (the security settings pages open only for admins and allowed roles, N-050) */
  async dlp(): Promise<unknown> {
    await this.access.requireSecuritySettingsView();
    return this.one(Prisma.sql`SELECT dlp_settings_json() AS j`);
  }

  /** GET /settings/credential-rotation-health (SET-05: admin.settings in the
   * database door; id/time/action/key only, never a value, audit rows are
   * append-only and are not rewritten). */
  async credentialRotationHealth(): Promise<unknown> {
    await this.access.requireSecuritySettingsView();
    // SET-05: metadata only (name/status/kek_version/last rotation),
    // strictly redacted before it leaves the API.
    return redactSecrets(await this.one(Prisma.sql`SELECT settings_credential_rotation_status() AS j`));
  }

  /** POST /settings/credential-rotation/record (SET-05: after rotating the
   * credential in its own door, record it so the health list closes; the
   * database door requires admin.settings and never touches audit rows). */
  async recordCredentialRotation(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.access.requireSecuritySettingsView();
    await this.stepUp.require(auth);
    const body = (raw ?? {}) as { key?: unknown; note?: unknown; kek_version?: unknown };
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    if (!key) throw problems.validation([{ path: '/key', code: 'required', message: 'key is required' }]);
    const note = typeof body.note === 'string' ? body.note : '';
    const kekVersion = typeof body.kek_version === 'number' && Number.isInteger(body.kek_version) && body.kek_version >= 1
      ? body.kek_version : null;
    return redactSecrets(await this.one(Prisma.sql`SELECT settings_credential_rotation_record(${key}::text, ${note}::text, ${kekVersion}::int) AS j`));
  }

  /** POST /settings/dlp/versions (step-up) */
  async publishDlp(auth: AuthContext, raw: unknown): Promise<unknown> {
    const { reason, rest } = split(raw);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_publish_dlp(${JSON.stringify(rest)}::jsonb, ${reason}::text) AS j`);
  }

  // ------------------------------------------------------------------ idle-task alert
  /** GET /settings/idle-task-alert (every signed-in user: it drives the stale badge) */
  idle(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT idle_task_alert_json() AS j`);
  }

  /** PUT /settings/idle-task-alert (If-Match) */
  setIdle(ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    return this.one(Prisma.sql`SELECT admin_set_idle_task_alert(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);
  }

  // ------------------------------------------------------------------ expiry radar (migration 0760; reminder sources 4731)
  /** The two reminder keys of expiry.radar as stored (the register door does not carry them). */
  private async reminderKeys(): Promise<{ contract_payments: ReminderSource; delegation_ends: DelegationEnds }> {
    const rows = await this.db.tx.$queryRaw<{ v: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT value AS v FROM settings WHERE key = 'expiry.radar'`,
    );
    const v = rows[0]?.v ?? {};
    return { contract_payments: normSource(v.contract_payments), delegation_ends: normDelegationEnds(v.delegation_ends) };
  }

  /** GET /settings/expiry-radar (System Admin or a delegate of admin.settings: the radar's lead times, the date fields that can be chosen, and the contract-payment and end reminders) */
  async expiryRadar(): Promise<{ version: number } & Record<string, unknown>> {
    const base = await this.one<Record<string, unknown> & { version: number }>(Prisma.sql`SELECT expiry_radar_json() AS j`);
    return { ...base, ...(await this.reminderKeys()) };
  }

  /**
   * PUT /settings/expiry-radar (If-Match). The register list goes through admin_set_expiry_radar (rights, reason, version, audit); that door
   * replaces the whole setting value, so the two reminder keys are merged back in the same transaction through
   * admin_set_expiry_radar_reminders. A body without them keeps the stored values, so no save can silently drop or switch them.
   */
  async setExpiryRadar(ifMatch: string | undefined, raw: unknown): Promise<{ version: number } & Record<string, unknown>> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    const { contract_payments, delegation_ends, ...registers } = rest;
    const current = await this.reminderKeys();
    const errs: FieldError[] = [];
    const contract = contract_payments === undefined
      ? current.contract_payments
      : parseSource('contract_payments', contract_payments, [], {}, errs);
    const delegation = delegation_ends === undefined
      ? current.delegation_ends
      : parseSource('delegation_ends', delegation_ends, ['roles', 'delegations', 'groups'], current.delegation_ends as unknown as Record<string, boolean>, errs);
    if (errs.length > 0) throw problems.validation(errs);
    const saved = await this.one<Record<string, unknown> & { version: number }>(
      Prisma.sql`SELECT admin_set_expiry_radar(${JSON.stringify(registers)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
    const merged = await this.one<{ contract_payments: ReminderSource; delegation_ends: DelegationEnds }>(
      Prisma.sql`SELECT admin_set_expiry_radar_reminders(${JSON.stringify(contract)}::jsonb, ${JSON.stringify(delegation)}::jsonb, ${reason}::text) AS j`,
    );
    return { ...saved, ...merged };
  }

  // ------------------------------------------------------------------ table display (W8, migration 0148)
  /** GET /settings/table-display (every signed-in user: every site-data table starts from these defaults) */
  tableDisplay(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT table_display_json() AS j`);
  }

  /** PUT /settings/table-display (If-Match) */
  setTableDisplay(ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    return this.one(Prisma.sql`SELECT admin_set_table_display(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);
  }

  // ------------------------------------------------------------------ interface features (migration 0280)
  /** GET /settings/ui-features (every signed-in user: the avatars, the New badge and the other interface features read it) */
  uiFeatures(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT ui_features_json() AS j`);
  }

  /** PUT /settings/ui-features (If-Match) */
  async setUiFeatures(ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    await this.assertSiteHubIdentifiersExist(rest);
    await this.assertFieldRegisters(rest);
    return this.one(Prisma.sql`SELECT admin_set_ui_features(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);
  }

  /**
   * Site Hub slice 1: a list identifier must name a real thing, not merely match a pattern. The database
   * validator (migration 12414) checks the shape; here, before the save door, register_key/field_codes are
   * checked against the one register catalogue (register_definitions/register_fields, active rows), stage_code
   * against the PLC template stages (#3916) and package_code against live WBS work packages (#3873, through
   * the definer door of migration 12414 because the application role holds no grant on pmo_wbs_nodes).
   * An unknown identifier is refused 422 at /sections/site_hub/names, the same path the shape validator uses.
   */
  private async assertSiteHubIdentifiersExist(rest: Record<string, unknown>): Promise<void> {
    const sections = rest.sections as Record<string, unknown> | undefined;
    const hub = sections?.site_hub as Record<string, unknown> | undefined;
    const names = Array.isArray(hub?.names) ? (hub.names as Record<string, unknown>[]) : [];
    const rows = names.filter((n) => n && typeof n === 'object');
    if (!rows.some((n) => n.register_key !== undefined || n.stage_code !== undefined || n.package_code !== undefined)) return;
    const errs: FieldError[] = [];
    const bad = (what: string) => errs.push({ path: '/sections/site_hub/names', code: 'invalid', message: `Site Hub list identifier ${what} does not exist.` });
    const regKeys = [...new Set(rows.map((n) => n.register_key).filter((v): v is string => typeof v === 'string'))];
    if (regKeys.length) {
      const found = await this.db.tx.$queryRaw<{ register_key: string }[]>(Prisma.sql`
        SELECT register_key FROM register_definitions WHERE register_key = ANY(${regKeys}::text[]) AND is_active`);
      const known = new Set(found.map((r) => r.register_key));
      for (const k of regKeys) if (!known.has(k)) bad(`register_key ${k}`);
      const fieldPairs = rows.flatMap((n) => (typeof n.register_key === 'string' && Array.isArray(n.field_codes)
        ? n.field_codes.filter((f): f is string => typeof f === 'string').map((f) => ({ reg: n.register_key as string, field: f }))
        : []));
      if (fieldPairs.length) {
        const fields = await this.db.tx.$queryRaw<{ register_key: string; code: string }[]>(Prisma.sql`
          SELECT register_key, code FROM register_fields
          WHERE register_key = ANY(${[...new Set(fieldPairs.map((p) => p.reg))]}::text[])
            AND code = ANY(${[...new Set(fieldPairs.map((p) => p.field))]}::text[]) AND is_active`);
        const knownFields = new Set(fields.map((f) => `${f.register_key}\u0000${f.code}`));
        for (const p of fieldPairs) if (!knownFields.has(`${p.reg}\u0000${p.field}`)) bad(`field_code ${p.field} of register ${p.reg}`);
      }
    }
    const stages = new Set(PLC_TELECOM_TEMPLATE.map((s) => s.code));
    for (const n of rows) if (typeof n.stage_code === 'string' && !stages.has(n.stage_code)) bad(`stage_code ${n.stage_code}`);
    const pkgs = [...new Set(rows.map((n) => n.package_code).filter((v): v is string => typeof v === 'string'))];
    for (const code of pkgs) {
      const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT site_hub_package_code_exists(${code}::text) AS ok`);
      if (r[0]?.ok !== true) bad(`package_code ${code}`);
    }
    if (errs.length) throw problems.validation(errs);
  }

  /**
   * Field mode (item 67, migration 999711): field_registers.keys defaults to [] (off).
   * The database validator (1502) checks only the shape/regex; here every key must
   * name a register that exists, is active and enabled, is allowed offline (not a
   * matrix-only/scope row, rules.offline_allowed not false) and can actually be
   * filled without a connection: every required writable field is a simple type,
   * a list with values, or a list_code whose catalogue has an active value.
   * A required user/file/multi/child/warehouse field needs a live picker/upload,
   * so such a register is refused at save time instead of failing in the field.
   */
  private async assertFieldRegisters(rest: Record<string, unknown>): Promise<void> {
    const sections = rest.sections as Record<string, unknown> | undefined;
    const fr = sections?.field_registers as Record<string, unknown> | undefined;
    if (!fr || fr.keys === undefined) return;
    const path = '/sections/field_registers/keys';
    const errs: FieldError[] = [];
    const bad = (message: string) => errs.push({ path, code: 'invalid', message });
    if (!Array.isArray(fr.keys)) { bad('A list of register keys.'); throw problems.validation(errs); }
    const keys = fr.keys as unknown[];
    if (keys.length > 20) bad('Up to 20 registers.');
    for (const k of keys) {
      if (typeof k !== 'string' || !/^[a-z0-9_]{2,40}$/.test(k)) bad(`Register key ${String(k)}: lower case letters, digits and underscore.`);
    }
    const strs = keys.filter((k): k is string => typeof k === 'string');
    if (new Set(strs).size !== strs.length) bad('Each register once.');
    if (errs.length) throw problems.validation(errs);
    if (!strs.length) return;
    const defs = await this.db.tx.$queryRaw<{ register_key: string; enabled: boolean; is_active: boolean; rules: Record<string, unknown> | null }[]>(Prisma.sql`
      SELECT register_key, enabled, is_active, rules FROM register_definitions WHERE register_key = ANY(${strs}::text[])`);
    const byKey = new Map(defs.map((d) => [d.register_key, d]));
    for (const k of strs) {
      const d = byKey.get(k);
      if (!d) { bad(`Register ${k} does not exist.`); continue; }
      if (!d.is_active || !d.enabled) bad(`Register ${k} is not enabled.`);
      const rules = d.rules ?? {};
      if (rules.offline_allowed === false || rules.matrix_only === true || typeof rules.scope_of === 'string') {
        bad(`Register ${k} is not allowed for offline Field mode entry.`);
      }
    }
    const fields = await this.db.tx.$queryRaw<{ register_key: string; code: string; field_type: string; options: unknown; list_catalogue: string | null; catalogue_values: number }[]>(Prisma.sql`
      SELECT f.register_key, f.code, f.field_type, f.options, f.list_catalogue,
             (SELECT count(*)::int FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.is_active) AS catalogue_values
        FROM register_fields f
       WHERE f.register_key = ANY(${strs}::text[]) AND f.is_active AND f.required AND NOT f.derived`);
    const simple = new Set(['text', 'number', 'date', 'yes_no', 'external_team', 'currency', 'percentage']);
    for (const f of fields) {
      if (simple.has(f.field_type)) continue;
      if (f.field_type === 'list') {
        const opts = f.options;
        const hasValues = (Array.isArray(opts) && opts.length > 0)
          || (opts !== null && typeof opts === 'object' && (opts as { source?: string }).source === 'permit_types');
        if (!hasValues) bad(`Register ${f.register_key} field ${f.code} is a list with no values to choose offline.`);
        continue;
      }
      if (f.field_type === 'list_code') {
        if (!f.list_catalogue || f.catalogue_values < 1) bad(`Register ${f.register_key} field ${f.code} is a list_code with no active catalogue value offline.`);
        continue;
      }
      bad(`Register ${f.register_key} field ${f.code} (${f.field_type}) cannot be filled offline; user/file and live-picker fields need a connection.`);
    }
    if (errs.length) throw problems.validation(errs);
  }

  // ------------------------------------------------------------------ one-click grant (K-4, migration 10600)
  /** GET /settings/one-click-grant (the one-click access grant switch, off by default) */
  oneClickGrant(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT one_click_grant_json() AS j`);
  }

  /** PUT /settings/one-click-grant (If-Match; step-up; the database door is System Admin only, validates the reason and audits) */
  async setOneClickGrant(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    if (typeof rest.enabled !== 'boolean' || typeof rest.notify_requester !== 'boolean') {
      throw problems.validation([{ path: '/', code: 'invalid', message: 'Send enabled and notify_requester, both true or false.' }]);
    }
    if (reason === null || reason.trim().length < 3) {
      throw problems.validation([{ path: '/reason', code: 'invalid', message: 'A reason of 3 to 1000 characters.' }]);
    }
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_one_click_grant(${rest.enabled}::boolean, ${rest.notify_requester}::boolean, ${reason}::text, ${version}::int) AS j`);
  }

  // ------------------------------------------------------------------ due date escalation (migration 9886)
  /** GET /settings/due-date-escalation (view on admin.settings): the stored policy (9886)
   * with the pure-helper preview the screen shows — labels, the seeded default, whether the
   * current hour is inside quiet hours, and the notify/escalate action per overdue day. */
  async dueDateEscalation(): Promise<{ version: number } & Record<string, unknown>> {
    const stored = await this.one<{ version: number } & Record<string, unknown>>(Prisma.sql`SELECT due_date_escalation_json() AS j`);
    const policy: DueDateEscalationPolicy = {
      ...DUE_DATE_ESCALATION_DEFAULT,
      ...(stored as Partial<DueDateEscalationPolicy>),
      channels: { ...DUE_DATE_ESCALATION_DEFAULT.channels,
        ...((stored.channels ?? {}) as Partial<DueDateEscalationPolicy['channels']>) },
    };
    const hour = new Date().getUTCHours();
    return { ...stored, labels: DUE_DATE_LABELS, defaults: DUE_DATE_ESCALATION_DEFAULT, default_policy: DUE_DATE_ESCALATION_DEFAULT,
      quiet_now: inQuietHours(hour, policy),
      preview: policy.overdue_days.map((d) => ({ days_overdue: d, ...overdueAction(d, hour, policy) })) };
  }

  /** PUT /settings/due-date-escalation (If-Match) */
  setDueDateEscalation(ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    return this.one(Prisma.sql`SELECT admin_set_due_date_escalation(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);
  }

  // ------------------------------------------------------------------ notification policy
  /** GET /settings/notification-policy (view on admin.settings) */
  policy(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT notification_policy_json() AS j`);
  }

  /** GET /settings/notification-policy/catalogue (view on admin.settings) */
  catalogue(): Promise<unknown> {
    return this.one(Prisma.sql`SELECT notification_catalogue_json() AS j`);
  }

  /** PUT /settings/notification-policy (If-Match; step-up and a System Admin for the security and system rows) */
  setPolicy(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    return this.withStepUp(auth, Prisma.sql`SELECT admin_set_notification_policy(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);
  }

  // ------------------------------------------------------------------ unified notifications module (ENG-24, 3030)
  /** GET /settings/notifications-module (view on admin.settings) */
  notificationsModule(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT notifications_module_json() AS j`);
  }

  /** PUT /settings/notifications-module (If-Match; the database door is System Admin only and asks the step-up, validates the reason and audits) */
  setNotificationsModule(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    const keys = Object.keys(rest);
    if (keys.length !== 1 || typeof rest.enabled !== 'boolean') {
      throw problems.validation([{ path: '/enabled', code: 'invalid', message: 'Only enabled (true or false) is accepted.' }]);
    }
    return this.withStepUp(auth, Prisma.sql`SELECT admin_set_notifications_module(${rest.enabled}::boolean, ${reason}::text, ${version}::int) AS j`);
  }

  // ------------------------------------------------------------------ committee policy links (m209, migration 10602)
  /** GET /settings/committee-policy-links (view on admin.settings) */
  committeePolicyLinks(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT committee_policy_links_settings_json() AS j`);
  }

  /** PUT /settings/committee-policy-links (If-Match; the database door is System Admin only, validates the reason and audits) */
  setCommitteePolicyLinks(ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    const version = parseIfMatch(ifMatch);
    const { reason, rest } = split(raw);
    return this.one(Prisma.sql`SELECT admin_set_committee_policy_links(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);

  // ------------------------------------------------------------------ multi-project layer (m205, migration 10602)
  /** GET /settings/project-register-links (view on admin.settings) */
  projectRegisterLinks(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT project_register_links_settings_json() AS j`);

  /** PUT /settings/project-register-links (If-Match; the database door is System Admin only, validates the reason and audits) */
  setProjectRegisterLinks(ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT admin_set_project_register_links(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);

  // ------------------------------------------------------------------ Report Center foundation (10000, R1-1)
  /** GET /settings/reports-config (view on admin.settings) */
  reportsConfig(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT reports_config_json() AS j`);

  /** PUT /settings/reports-config (If-Match; the database door is System Admin or full settings delegate + reason + step-up + audit) */
  setReportsConfig(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    return this.withStepUp(auth, Prisma.sql`SELECT admin_set_reports_config(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);

  /** GET /settings/reports-company-contacts (view on admin.settings) */
  reportsCompanyContacts(): Promise<{ version: number }> {
    return this.one(Prisma.sql`SELECT reports_company_contacts_json() AS j`);

  /** PUT /settings/reports-company-contacts (If-Match; the database door is System Admin or full settings delegate + reason + step-up + audit) */
  setReportsCompanyContacts(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<{ version: number }> {
    return this.withStepUp(auth, Prisma.sql`SELECT admin_set_reports_company_contacts(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${version}::int) AS j`);
}
