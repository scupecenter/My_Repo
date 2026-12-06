import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { MailService } from "../mail/mail.service";
import { RegistersService } from "../registers/registers.service";
import {
  clientErrorSchema, gap2OpsPutSchema, holdSchema, reasonSchema, sandboxCreateSchema, subscriptionSchema,
  type Gap2OpsConfig,
} from "./gap2-ops.schema";

interface OpsJson { version: number; config: Gap2OpsConfig; updated_at: string | null; updated_by: string | null }

/**
 * GAP2-12..18 top-ups (migration 9121): the automation layer over the existing doors. Every switch defaults
 * off; a run is triggered by a person (or the existing job runner calling the same door) and creates DRAFTS
 * only through the register's own create path as the caller, so register rights, region and field rules apply
 * unchanged. Runs are deduped and audited in gap2_runs; settings writes need admin.settings edit + reason +
 * If-Match; legal deletion additionally needs a fresh step-up (checked in the database door).
 */
@Injectable()
export class Gap2OpsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
    private readonly mail: MailService,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return r[0]!.j;
  }

  async get() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.one<OpsJson>(Prisma.sql`SELECT gap2_ops_json() AS j`);
  }

  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(gap2OpsPutSchema, raw);
    return this.one<OpsJson>(Prisma.sql`
      SELECT admin_save_gap2_ops(${JSON.stringify(b.config)}::jsonb, ${b.reason}::text, ${parseIfMatch(ifMatch)}::int) AS j`);
  }

  private async config(): Promise<Gap2OpsConfig> {
    return (await this.one<OpsJson>(Prisma.sql`SELECT gap2_ops_json() AS j`)).config;
  }

  private recordRun(kind: string, dedupe: string, payload: unknown, result: unknown) {
    return this.one<{ id: string; created: boolean; result: unknown }>(Prisma.sql`
      SELECT gap2_record_run(${kind}::text, ${dedupe}::text, ${JSON.stringify(payload)}::jsonb, ${JSON.stringify(result)}::jsonb) AS j`);
  }

  /** GAP2-12: one draft purchase request per supplier group for items at/under their reorder level. */
  async autoPurchaseRequests(auth: AuthContext) {
    await this.access.requireAdmin("admin.settings", "edit");
    const cfg = (await this.config()).warehouse_auto_po;
    if (!cfg.enabled) throw new ProblemException(409, "invalid_transition", { detail: "Auto purchase requests are switched off." });
    if (!cfg.register_key) throw new ProblemException(409, "invalid_transition", { detail: "Set the purchase-request register first." });
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT l.item_id::text AS item_id, i.item_code, i.name AS item_name, i.unit AS uom,
        l.reorder_level::float8 AS reorder_level, l.reorder_qty::float8 AS reorder_qty,
        coalesce(s.available, 0)::float8 AS available,
        sup.supplier_party_id::text AS supplier_party_id, sup.supplier
      FROM warehouse_reorder_limits l
      JOIN warehouse_items i ON i.id = l.item_id AND i.is_active
      LEFT JOIN wh_stock_levels(NULL::uuid, NULL::uuid) s ON s.item_id = l.item_id
      LEFT JOIN LATERAL (SELECT x.supplier_party_id, e.name AS supplier FROM warehouse_item_suppliers x
        JOIN external_parties e ON e.id = x.supplier_party_id AND e.is_active
        WHERE x.item_id = l.item_id ORDER BY x.is_preferred DESC, e.name LIMIT 1) sup ON true
      WHERE coalesce(s.available, 0) <= l.reorder_level ORDER BY i.item_code COLLATE "C"`);
    const today = new Date().toISOString().slice(0, 10);
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const r of rows) {
      const key = cfg.group_by_supplier ? String(r.supplier_party_id ?? "no-supplier") : "all";
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const created: unknown[] = [];
    const skipped: string[] = [];
    for (const [supplier, items] of groups) {
      const dedupe = `auto_po:${today}:${supplier}:${items.map((i) => i.item_id).join(",")}`;
      const prior = await this.one<unknown>(Prisma.sql`SELECT gap2_run_lookup(${dedupe}::text) AS j`);
      if (prior) { skipped.push(supplier); continue; }
      const lines = items.map((i) => {
        const qty = Number(i.reorder_qty ?? Math.max(Number(i.reorder_level) - Number(i.available), 1));
        return `${i.item_code} ${i.item_name}: available ${i.available} ${i.uom ?? ""}, reorder level ${i.reorder_level}, order ${qty}`;
      });
      const rec = await this.registers.create(auth, cfg.register_key, {
        ...(cfg.record_type ? { record_type: cfg.record_type } : {}),
        ...(supplier !== "no-supplier" && supplier !== "all" ? { external_party_id: supplier } : {}),
        data: { remark: `Auto purchase request (low stock, ${today})\n${lines.join("\n")}` },
      }).catch((e: unknown) => {
        // A register without a remark field still gets the draft; the lines live in the run journal.
        if (e instanceof ProblemException && e.getStatus() === 422) {
          return this.registers.create(auth, cfg.register_key!, {
            ...(cfg.record_type ? { record_type: cfg.record_type } : {}),
            data: {},
          });
        }
        throw e;
      });
      const run = await this.recordRun("auto_po", dedupe, { supplier, items }, { record_id: rec.id, register_key: cfg.register_key });
      if (run.created) created.push({ supplier, record_id: rec.id, items: items.length });
      else skipped.push(supplier);
    }
    return { created, skipped, low_stock_items: rows.length };
  }

  /** GAP2-13: generate due PM work orders for profiles with auto_generate, embedding checklist + spare parts. */
  async autoWorkOrders(auth: AuthContext) {
    await this.access.requireAdmin("admin.settings", "edit");
    const cfg = await this.config();
    if (!cfg.pm_auto_wo.enabled) throw new ProblemException(409, "invalid_transition", { detail: "Auto work orders are switched off." });
    const pm = await this.one<{ today: string; schedules: Record<string, unknown>[] }>(
      Prisma.sql`SELECT pm_schedules_json() AS j`);
    const horizon = new Date(`${pm.today}T00:00:00Z`);
    horizon.setUTCDate(horizon.getUTCDate() + cfg.pm_auto_wo.lead_days);
    const created: unknown[] = [];
    for (const profile of cfg.pm_profiles.filter((p) => p.auto_generate)) {
      const s = pm.schedules.find((x) => x.id === profile.schedule_id);
      if (!s || s.active === false || String(s.next_due) > horizon.toISOString().slice(0, 10)) continue;
      const data = {
        ...((s.data as Record<string, unknown>) ?? {}),
        pm_checklist: profile.checklist.map((c) => ({ ...c, done: false })),
        pm_spare_parts: profile.spare_parts,
        pm_schedule_id: profile.schedule_id,
      };
      const rec = await this.registers.create(auth, String(s.register_key), {
        ...(s.site_id ? { site_id: s.site_id } : {}),
        ...(s.record_type ? { record_type: s.record_type } : {}),
        data,
      }).catch((e: unknown) => {
        if (e instanceof ProblemException && e.getStatus() === 422) {
          return this.registers.create(auth, String(s.register_key), {
            ...(s.site_id ? { site_id: s.site_id } : {}),
            ...(s.record_type ? { record_type: s.record_type } : {}),
            data: (s.data as Record<string, unknown>) ?? {},
          });
        }
        throw e;
      });
      await this.one(Prisma.sql`SELECT pm_schedule_mark_generated(${profile.schedule_id}::text, ${String(rec.id)}::uuid) AS j`);
      const run = await this.recordRun("auto_wo", `auto_wo:${profile.schedule_id}:${String(s.next_due)}`,
        { checklist: profile.checklist, spare_parts: profile.spare_parts }, { record_id: rec.id, register_key: s.register_key });
      created.push({ schedule_id: profile.schedule_id, record_id: rec.id, deduped: !run.created });
    }
    return { created };
  }

  /** GAP2-14: report subscriptions (extra recipients) + delivery to them through the mail door. */
  async subscriptions(scheduleId?: string) {
    await this.access.requireAdmin("admin.settings", "view");
    return this.one(Prisma.sql`SELECT gap2_subscriptions_json(${scheduleId ?? null}::text) AS j`);
  }

  async saveSubscription(raw: unknown) {
    const b = parse(subscriptionSchema, raw);
    return this.one(Prisma.sql`
      SELECT gap2_subscription_save(${b.schedule_id}::text, ${b.subscriber_user_id}::uuid, ${b.active}::boolean, ${b.reason}::text) AS j`);
  }

  async deliverReport(scheduleId: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(reasonSchema, raw);
    const cfg = (await this.config()).report_subscriptions;
    if (!cfg.enabled) throw new ProblemException(409, "invalid_transition", { detail: "Report subscriptions are switched off." });
    const subs = await this.one<{ subscriber_user_id: string; active: boolean }[]>(
      Prisma.sql`SELECT gap2_subscriptions_json(${scheduleId}::text) AS j`);
    const active = subs.filter((s) => s.active);
    const day = new Date().toISOString().slice(0, 10);
    let mailed = 0;
    for (const s of active) {
      const id = await this.mail.sendToUser(s.subscriber_user_id, {
        kind: "gap2.report_subscription",
        subject: `Scheduled report ${scheduleId} is ready`,
        text: `The scheduled report "${scheduleId}" has run. Open Exports in the system to download it.\n\n${b.reason}`,
        dedupKey: `gap2-report:${scheduleId}:${s.subscriber_user_id}:${day}`,
      });
      if (id) mailed += 1;
    }
    const run = await this.recordRun("report_delivery", `report_delivery:${scheduleId}:${day}`,
      { subscribers: active.length }, { mailed });
    return { schedule_id: scheduleId, subscribers: active.length, mailed, deduped: !run.created };
  }

  /** GAP2-15: client-error aggregation + threshold alert to System Admins. */
  async reportClientError(raw: unknown) {
    const b = parse(clientErrorSchema, raw);
    const r = await this.one<{ id: string; occurrences: number; alert_due: boolean }>(Prisma.sql`
      SELECT gap2_client_error_report(${b.fingerprint}::text, ${b.message}::text, ${b.stack ?? null}::text, ${b.path ?? null}::text) AS j`);
    if (r.alert_due) {
      const admins = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT u.id::text AS id FROM users u
        JOIN group_members gm ON gm.user_id = u.id
        JOIN groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
        WHERE u.status = 'active'`);
      for (const a of admins) {
        await this.mail.sendToUser(a.id, {
          kind: "gap2.client_error_alert",
          subject: `Client error alert: ${b.message.slice(0, 120)}`,
          text: `A client error reached the alert threshold (${r.occurrences} occurrences).\nPath: ${b.path ?? "-"}\nFingerprint: ${b.fingerprint}`,
          dedupKey: `gap2-client-error:${r.id}:${a.id}:${new Date().toISOString().slice(0, 10)}`,
        });
      }
      await this.recordRun("client_error_alert", `client_error_alert:${r.id}:${new Date().toISOString().slice(0, 10)}`,
        { fingerprint: b.fingerprint }, { occurrences: r.occurrences, admins: admins.length });
    }
    return r;
  }

  async clientErrors() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.one(Prisma.sql`SELECT gap2_client_errors_json() AS j`);
  }

  async ackClientError(id: string, raw: unknown) {
    const b = parse(reasonSchema, raw);
    return this.one(Prisma.sql`SELECT gap2_client_error_ack(${id}::uuid, ${b.reason}::text) AS j`);
  }

  /** GAP2-17: settings sandbox draft -> test -> promote/reject. */
  async sandboxList() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.one(Prisma.sql`SELECT gap2_sandbox_json() AS j`);
  }

  async sandboxCreate(raw: unknown) {
    const b = parse(sandboxCreateSchema, raw);
    return this.one(Prisma.sql`
      SELECT gap2_sandbox_create(${b.setting_key}::text, ${JSON.stringify(b.proposed)}::jsonb, ${b.reason}::text) AS j`);
  }

  async sandboxTest(id: string) {
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one(Prisma.sql`SELECT gap2_sandbox_test(${id}::uuid) AS j`);
  }

  async sandboxPromote(id: string, raw: unknown) {
    const b = parse(reasonSchema, raw);
    return this.one(Prisma.sql`SELECT gap2_sandbox_promote(${id}::uuid, ${b.reason}::text) AS j`);
  }

  async sandboxReject(id: string, raw: unknown) {
    const b = parse(reasonSchema, raw);
    return this.one(Prisma.sql`SELECT gap2_sandbox_reject(${id}::uuid, ${b.reason}::text) AS j`);
  }

  /** GAP2-18: retention holds, scan and legal deletion. */
  async retention() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.one(Prisma.sql`SELECT gap2_retention_json() AS j`);
  }

  async saveHold(raw: unknown) {
    const b = parse(holdSchema, raw);
    return this.one(Prisma.sql`
      SELECT gap2_retention_hold_save(${b.type_key}::text, ${b.entity_id}::text, ${b.active}::boolean, ${b.reason}::text) AS j`);
  }

  async retentionScan() {
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one(Prisma.sql`SELECT gap2_retention_scan() AS j`);
  }

  async retentionDelete(id: string, raw: unknown) {
    const b = parse(reasonSchema, raw);
    return this.one(Prisma.sql`SELECT gap2_retention_delete(${id}::uuid, ${b.reason}::text) AS j`);
  }
}
