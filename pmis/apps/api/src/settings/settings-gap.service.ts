import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';

export interface GapSettingsValues {
  approval_digest: { enabled: boolean; stale_days: number; registers: Record<string, unknown>; version: number };
  manual_items_roles: string[];
  calc_timezone: string;
  exclude_overrides: boolean;
  audit_entity_modules: Record<string, string>;
  audit_full_reader_roles: string[];
  audit_team_lead_roles: string[];
  export_link_days: number;
  address_send_per_hour: number;
  form_blank_rows: { DN: number; RN: number; PAC: number };
  master_order_status_derived: { open: string; completed: string; completion_field: string | null };
  trip_settings: { red_after_days: number; escalate_en: string; escalate_ar: string; version: number };
  om_team_assigned: boolean;
}

/**
 * Settings > Data > Other settings (settings editable-values audit, migration 4003). Reads and edits the six non-security seeded settings
 * this screen owns (forms.blank_rows.DN/RN/PAC are three keys behind one card), plus calc.timezone and
 * dashboard.exclude_overrides. drafts.retention_days, calc.gate_lock_exempt_tasks, calc.milestone_ge_gate and dashboard.health_approved_factors
 * are edited by the System values screen, not duplicated here. Read needs `admin.settings` view, edit needs
 * `admin.settings` edit for all regions plus a reason; every write goes through the audited door of migration 4003 (closed body, audit row
 * `settings_gap_update`). The security-classified keys of the audit (invitations.expiry_hours and the log/sign-in/MFA keys) stay code-only.
 */
@Injectable()
export class SettingsGapService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  async get(): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ key: string; value: unknown }[]>(Prisma.sql`
      SELECT key, value FROM settings
       WHERE key IN ('approvals.digest', 'calc.timezone', 'dashboard.exclude_overrides', 'dashboard.manual_items.roles',
                     'logs.audit.entity_modules', 'logs.audit.full_reader_roles', 'logs.audit.team_lead_roles',
                     'documents.export_link_days', 'mail.address_send_per_hour',
                     'forms.blank_rows.DN', 'forms.blank_rows.RN', 'forms.blank_rows.PAC',
                     'imports.master_order_status_derived', 'trip.settings', 'views.om_team_assigned')`);
    const m = new Map(rows.map((r) => [r.key, r.value]));
    const digest = (m.get('approvals.digest') ?? {}) as Record<string, unknown>;
    const trip = (m.get('trip.settings') ?? {}) as Record<string, unknown>;
    const num = (v: unknown, d: number): number => (typeof v === 'number' ? v : d);
    const arr = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).map(String) : []);
    return {
      approval_digest: {
        enabled: digest.enabled === true,
        stale_days: num(digest.stale_days, 3),
        registers: (digest.registers ?? {}) as Record<string, unknown>,
        version: num(digest.version, 0),
      },
      manual_items_roles: arr(m.get('dashboard.manual_items.roles')),
      calc_timezone: String(m.get('calc.timezone') ?? 'Africa/Tripoli'),
      exclude_overrides: m.get('dashboard.exclude_overrides') !== false,
      audit_entity_modules: (m.get('logs.audit.entity_modules') ?? {}) as Record<string, string>,
      audit_full_reader_roles: arr(m.get('logs.audit.full_reader_roles')),
      audit_team_lead_roles: arr(m.get('logs.audit.team_lead_roles')),
      export_link_days: num(m.get('documents.export_link_days'), 7),
      address_send_per_hour: num(m.get('mail.address_send_per_hour'), 20),
      form_blank_rows: { DN: num(m.get('forms.blank_rows.DN'), 3), RN: num(m.get('forms.blank_rows.RN'), 3), PAC: num(m.get('forms.blank_rows.PAC'), 3) },
      master_order_status_derived: {
        open: String((m.get('imports.master_order_status_derived') as Record<string, unknown> | undefined)?.open ?? 'Active'),
        completed: String((m.get('imports.master_order_status_derived') as Record<string, unknown> | undefined)?.completed ?? 'Completed'),
        completion_field: ((m.get('imports.master_order_status_derived') as Record<string, unknown> | undefined)?.completion_field ?? null) as string | null,
      },
      trip_settings: {
        red_after_days: num(trip.red_after_days, 0),
        escalate_en: String(trip.escalate_en ?? ''),
        escalate_ar: String(trip.escalate_ar ?? ''),
        version: num(trip.version, 0),
      },
      om_team_assigned: m.get('views.om_team_assigned') === true,
    };
  }

  private strArray(v: unknown): string[] | null {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || x.trim() === '')) return null;
    return v as string[];
  }

  private reasonOf(body: Record<string, unknown>): string {
    if (typeof body.reason !== 'string') throw problems.validation([{ path: '/reason', code: 'required', message: 'The reason is text.' }]);
    return body.reason;
  }

  private noExtra(body: Record<string, unknown>, keys: string[]): void {
    const extra = Object.keys(body).filter((k) => !keys.includes(k));
    if (extra.length) throw problems.validation(extra.map((k) => ({ path: `/${k}`, code: 'unknown_key', message: 'Unknown key.' })));
  }

  async setApprovalDigest(ifMatch: string | undefined, raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['enabled', 'stale_days', 'reason']);
    const reason = this.reasonOf(body);
    if (typeof body.enabled !== 'boolean' || typeof body.stale_days !== 'number') {
      throw problems.validation([{ path: '/enabled', code: 'invalid', message: 'enabled is true or false; stale_days is a number of days.' }]);
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_approval_digest(${body.enabled}::boolean, ${body.stale_days}::int, ${reason}::text, ${version}::int)`);
    return this.get();
  }

  async setStringList(door: 'manual_items_roles', raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['items', 'reason']);
    const reason = this.reasonOf(body);
    const items = this.strArray(body.items);
    if (items === null) throw problems.validation([{ path: '/items', code: 'invalid', message: 'A list of non-empty texts.' }]);
    const fn = { manual_items_roles: 'admin_set_manual_items_roles' }[door];
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ${Prisma.raw(fn)}(${JSON.stringify(items)}::jsonb, ${reason}::text)`);
    return this.get();
  }

  async setFormBlankRows(raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['form', 'rows', 'reason']);
    const reason = this.reasonOf(body);
    if (typeof body.form !== 'string' || typeof body.rows !== 'number') {
      throw problems.validation([{ path: '/form', code: 'invalid', message: 'form is DN, RN or PAC; rows is a number.' }]);
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_form_blank_rows(${body.form}::text, ${body.rows}::int, ${reason}::text)`);
    return this.get();
  }

  async setMasterOrderStatus(raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['open', 'completed', 'completion_field', 'reason']);
    const reason = this.reasonOf(body);
    if (typeof body.open !== 'string' || typeof body.completed !== 'string' || (body.completion_field !== null && typeof body.completion_field !== 'string')) {
      throw problems.validation([{ path: '/open', code: 'invalid', message: 'open and completed are texts; completion_field is a text or null.' }]);
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_master_order_status(${body.open}::text, ${body.completed}::text, ${(body.completion_field ?? null) as string | null}::text, ${reason}::text)`);
    return this.get();
  }

  async setTripSettings(ifMatch: string | undefined, raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['red_after_days', 'escalate_en', 'escalate_ar', 'reason']);
    const reason = this.reasonOf(body);
    if (typeof body.red_after_days !== 'number' || typeof body.escalate_en !== 'string' || typeof body.escalate_ar !== 'string') {
      throw problems.validation([{ path: '/red_after_days', code: 'invalid', message: 'red_after_days is a number; the message is a text in English and in Arabic.' }]);
    }
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_trip_settings(${body.red_after_days}::int, ${body.escalate_en}::text, ${body.escalate_ar}::text, ${reason}::text, ${version}::int)`);
    return this.get();
  }

  async setCalcTimezone(raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['timezone', 'reason']);
    const reason = this.reasonOf(body);
    if (typeof body.timezone !== 'string' || body.timezone.trim() === '') throw problems.validation([{ path: '/timezone', code: 'invalid', message: 'An IANA time zone name such as Africa/Tripoli.' }]);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_calc_timezone(${body.timezone}::text, ${reason}::text)`);
    return this.get();
  }

  async setExcludeOverrides(raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['exclude', 'reason']);
    const reason = this.reasonOf(body);
    if (typeof body.exclude !== 'boolean') throw problems.validation([{ path: '/exclude', code: 'invalid', message: 'true or false.' }]);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_exclude_overrides(${body.exclude}::boolean, ${reason}::text)`);
    return this.get();
  }

  /** The three audit-visibility keys (owner decision 2026-12-04): a step-up on top of admin.settings edit, like every security surface. */
  /** 4004: the two security knobs (owner decision 2026-12-04): a step-up on top of admin.settings edit, like the audit-visibility keys. */
  private async setKnob(door: 'export_link_days' | 'address_send_per_hour', auth: AuthContext, raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['value', 'reason']);
    const reason = this.reasonOf(body);
    const v = body.value;
    if (typeof v !== 'number' || !Number.isInteger(v)) throw problems.validation([{ path: '/value', code: 'invalid', message: 'A whole number.' }]);
    const fn = { export_link_days: 'admin_set_export_link_days', address_send_per_hour: 'admin_set_address_send_cap' }[door];
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ${Prisma.raw(fn)}(${v}::integer, ${reason}::text)`);
    return this.get();
  }

  private async setAuditList(door: 'audit_full_reader_roles' | 'audit_team_lead_roles', auth: AuthContext, raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['items', 'reason']);
    const reason = this.reasonOf(body);
    const items = this.strArray(body.items);
    if (items === null) throw problems.validation([{ path: '/items', code: 'invalid', message: 'A list of role codes.' }]);
    const fn = { audit_full_reader_roles: 'admin_set_audit_full_reader_roles', audit_team_lead_roles: 'admin_set_audit_team_lead_roles' }[door];
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ${Prisma.raw(fn)}(${JSON.stringify(items)}::jsonb, ${reason}::text)`);
    return this.get();
  }

  async setAuditEntityModules(auth: AuthContext, raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['map', 'reason']);
    const reason = this.reasonOf(body);
    const map = body.map;
    if (map === null || typeof map !== 'object' || Array.isArray(map)
        || Object.entries(map as Record<string, unknown>).some(([k, v]) => k.trim() === '' || typeof v !== 'string' || (v as string).trim() === '')) {
      throw problems.validation([{ path: '/map', code: 'invalid', message: 'An object of entity type to module key.' }]);
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT admin_set_audit_entity_modules(${JSON.stringify(map)}::jsonb, ${reason}::text)`);
    return this.get();
  }


  async setOmTeamAssigned(raw: unknown): Promise<GapSettingsValues> {
    await this.access.requireAdmin('admin.settings', 'edit');
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
    const body = raw as Record<string, unknown>;
    this.noExtra(body, ['assigned', 'reason']);
    const reason = this.reasonOf(body);
    if (typeof body.assigned !== 'boolean') throw problems.validation([{ path: '/assigned', code: 'invalid', message: 'true or false.' }]);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_set_om_team_assigned(${body.assigned}::boolean, ${reason}::text)`);
    return this.get();
  }
}
