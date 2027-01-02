import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { pmoDigestQuerySchema, pmoDigestSendSchema, pmoDigestSettingsSchema } from './pmo-settings-digest.schema';

export interface DigestSettings {
  version: number;
  enabled: boolean;
  day: number;
  time: string;
  channel: 'in_app' | 'email';
  recipients: string[];
  unsubscribed: string[];
}

export interface DigestChange {
  id: number;
  at: string;
  actor: { id: string; display_name: string; employee_id: string | null } | null;
  action: string;
  setting: string;
  reason: string | null;
  before: unknown;
  after: unknown;
  /** The deep link to the setting (C2-1 scheme; until the per-setting links land, the Settings home). */
  link: string;
}

const DIGEST_KEY = 'pmo.settings_digest';
const DIGEST_CAP = 2_147_483_646; // no cap on digest rows
const DEFAULTS: DigestSettings = { version: 1, enabled: false, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [] };

function mondayOf(d: Date): Date {
  const day = (d.getUTCDay() + 6) % 7;
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return m;
}

/**
 * C2-6: the weekly summary of PMO settings changes for the portfolio board (item: weekly summary
 * of PMO settings changes for the portfolio board). The summary is generated on demand from the
 * audit log — the PMO settings rows (`pmo.*` keys, entity_type `setting`) of one week, grouped by
 * setting, with before/after, the actor and a deep link — and empty weeks are skipped, never
 * sent. The push goes through the unified notifications module (an in-app notification, or an
 * email notification row for the module to deliver, by the channel setting); no new scheduler is
 * switched on here, and the digest itself is off by default. The send itself is audited, and
 * every board member can opt out (unsubscribe) without an admin.
 *
 * Today the PMO settings are portfolio-level keys, so the groups are by setting; project-level
 * grouping activates when project-scoped PMO settings (the P2-3 layers) land — no project is
 * invented from a row that carries none.
 */
@Injectable()
export class PmoSettingsDigestService {
  constructor(private readonly db: DbCallService, private readonly access: AccessService) {}

  private normalize(v: Record<string, unknown> | null | undefined): DigestSettings {
    if (!v || typeof v !== 'object') return { ...DEFAULTS };
    return {
      version: typeof v.version === 'number' ? v.version : 1,
      enabled: v.enabled === true,
      day: typeof v.day === 'number' ? v.day : 1,
      time: typeof v.time === 'string' ? v.time : '09:00',
      channel: v.channel === 'email' ? 'email' : 'in_app',
      recipients: Array.isArray(v.recipients) ? v.recipients.filter((x): x is string => typeof x === 'string') : [],
      unsubscribed: Array.isArray(v.unsubscribed) ? v.unsubscribed.filter((x): x is string => typeof x === 'string') : [],
    };
  }

  private async readSettings(): Promise<DigestSettings> {
    const r = await this.db.rows<{ value: Record<string, unknown> | null }>(
      Prisma.sql`SELECT value FROM settings WHERE key = ${DIGEST_KEY}`);
    return this.normalize(r[0]?.value);
  }

  /** The write goes through the definer door of migration 99973 (admin.settings edit for all regions, reason, If-Match version, audited); the app role writes no settings row directly. */
  private async writeSettings(next: DigestSettings, reason: string, version: number | null): Promise<DigestSettings> {
    const r = await this.db.guardedRows<{ j: Record<string, unknown> }>(
      Prisma.sql`SELECT pmo_settings_digest_save(${JSON.stringify(next)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return this.normalize(r[0]?.j);
  }

  private async requireBoardRead(auth: AuthContext): Promise<DigestSettings> {
    const s = await this.readSettings();
    if (!(auth.state.isAdmin || s.recipients.includes(auth.user.id) || s.unsubscribed.includes(auth.user.id))) {
      await this.access.requireModuleView(auth, 'admin.settings');
    }
    return s;
  }

  private async requireDigestEdit(auth: AuthContext): Promise<void> {
    if (auth.state.isAdmin) return;
    const r = await this.db.rows<{ ok: boolean }>(Prisma.sql`SELECT app_has_permission(${auth.user.id}::uuid, 'admin.settings', 'edit'::"PermissionAction") AS ok`);
    if (!r[0]?.ok) throw new ProblemException(403, 'action_forbidden', { detail: 'You cannot change the digest settings.' });
  }

  private weekBounds(raw: Record<string, unknown>): { monday: string; from: string; to: string } {
    const q = parse(pmoDigestQuerySchema, raw);
    const base = q.week ? new Date(`${q.week}T00:00:00Z`) : new Date();
    if (Number.isNaN(base.getTime())) throw problems.validation([{ path: '/week', code: 'invalid', message: 'YYYY-MM-DD.' }]);
    const monday = mondayOf(base);
    const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000);
    const fmt = (d: Date, end: boolean) => `${d.toISOString().slice(0, 10)}T${end ? '23:59:59' : '00:00:00'}Z`;
    return { monday: monday.toISOString().slice(0, 10), from: fmt(monday, false), to: fmt(sunday, true) };
  }

  private async weekChanges(from: string, to: string): Promise<{ changes: DigestChange[]; truncated: boolean }> {
    const rawRows = await this.db.rows<{
      id: bigint; at_text: string; actor_id: string | null; action: string; entity_id: string | null;
      before: unknown; after: unknown; reason: string | null;
    }>(Prisma.sql`SELECT a.id, log_ts_text(a.at) AS at_text, a.actor_id, a.action, a.entity_id, a.before, a.after, a.reason
      FROM log_audit_read(${JSON.stringify({ entity_type: 'setting', from, to })}::jsonb, ${DIGEST_CAP + 1}::int) a
      WHERE a.entity_id LIKE 'pmo.%' ORDER BY a.at DESC, a.id DESC`);
    const truncated = rawRows.length > DIGEST_CAP;
    const rows = truncated ? rawRows.slice(0, DIGEST_CAP) : rawRows;
    const ids = [...new Set(rows.map((r) => r.actor_id).filter((x): x is string => !!x))];
    const users = ids.length === 0 ? [] : await this.db.rows<{ id: string; display_name: string; employee_id: string | null }>(
      Prisma.sql`SELECT id::text AS id, display_name, employee_id FROM users WHERE id = ANY(${ids}::uuid[])`);
    const byId = new Map(users.map((u) => [u.id, u]));
    const changes = rows.map((r) => ({
      id: Number(r.id), at: r.at_text,
      actor: r.actor_id ? (byId.get(r.actor_id) ?? { id: r.actor_id, display_name: '', employee_id: null }) : null,
      action: r.action, setting: r.entity_id ?? '', reason: r.reason, before: r.before ?? null, after: r.after ?? null,
      link: `/admin/settings/all#setting:${r.entity_id ?? ''}`,
    }));
    return { changes, truncated };
  }

  /** GET /pmo/settings-digest?week= — the weekly summary, generated on demand. */
  async getDigest(auth: AuthContext, raw: Record<string, unknown>) {
    await this.requireBoardRead(auth);
    const { monday, from, to } = this.weekBounds(raw);
    const { changes, truncated } = await this.weekChanges(from, to);
    const groups = new Map<string, DigestChange[]>();
    for (const c of changes) {
      const list = groups.get(c.setting) ?? [];
      list.push(c);
      groups.set(c.setting, list);
    }
    return {
      week: monday, from, to, empty: changes.length === 0, truncated,
      change_count: changes.length,
      groups: [...groups.entries()].map(([setting, items]) => ({ setting, count: items.length, changes: items })),
    };
  }

  /** POST /pmo/settings-digest/deliveries — the manual send to the board members (empty weeks are skipped). */
  async send(auth: AuthContext, raw: unknown) {
    await this.requireDigestEdit(auth);
    const b = parse(pmoDigestSendSchema, raw);
    const settings = await this.readSettings();
    const { monday, from, to } = this.weekBounds({ week: b.week });
    const { changes } = await this.weekChanges(from, to);
    if (changes.length === 0) return { week: monday, sent: false, skipped: 'empty_week', change_count: 0 };
    const recipients = [...new Set(b.recipients ?? settings.recipients)].filter((id) => !settings.unsubscribed.includes(id));
    const channel = b.channel ?? settings.channel;
    const groupCount = new Set(changes.map((c) => c.setting)).size;
    const title = `PMO settings digest — week of ${monday} (${changes.length} changes)`;
    const body = `The portfolio board's weekly summary of PMO settings changes: ${changes.length} changes to ${groupCount} settings.`;
    const link = `/dashboard/pmo-settings-digest?week=${monday}`;
    if (recipients.length > 0) {
      // The one writer of migration 99973: notification rows are created only by definer
      // functions (app_grants revokes the app role's INSERT on notifications).
      await this.db.guardedRows(Prisma.sql`SELECT pmo_settings_digest_send(${recipients}::uuid[], ${channel}::text,
        ${title}::text, ${body}::text, ${link}::text) AS n`);
    }
    await this.db.rows(Prisma.sql`SELECT log_audit_write('pmo_settings_digest.send'::text, 'setting'::text, ${DIGEST_KEY}::text,
      '{}'::jsonb, ${JSON.stringify({ week: monday, recipients, channel, change_count: changes.length, groups: groupCount })}::jsonb, ${b.reason}::text)`);
    return { week: monday, sent: true, skipped: null, change_count: changes.length, groups: groupCount, recipients, channel };
  }

  /** GET /pmo/settings-digest/settings — the digest's own settings. */
  async getSettings(auth: AuthContext) {
    await this.requireBoardRead(auth);
    return this.readSettings();
  }

  /** PUT /pmo/settings-digest/settings — the digest's own settings (If-Match on the version). */
  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireDigestEdit(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(pmoDigestSettingsSchema, raw);
    const cur = await this.readSettings();
    if (version !== cur.version) {
      throw new ProblemException(412, 'precondition_failed', { detail: 'The digest settings changed since you read them. Read them again.' });
    }
    const { reason, ...rest } = b;
    return this.writeSettings({ ...rest, version: cur.version + 1 }, reason, version);
  }

  /** POST /pmo/settings-digest/unsubscriptions — a board member opts out of the digest. The door of migration 99973 adds only the caller to `unsubscribed` (a recipient, or already out), audited; no admin is needed and nothing else can change through it. */
  async unsubscribe(_auth: AuthContext) {
    const r = await this.db.guardedRows<{ j: Record<string, unknown> }>(
      Prisma.sql`SELECT pmo_settings_digest_unsubscribe() AS j`);
    return this.normalize(r[0]?.j);
  }
}
