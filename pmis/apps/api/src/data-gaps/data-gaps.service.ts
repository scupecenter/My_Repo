import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { decodeTypedCursor, encodeCursor } from '../common/cursor';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';
import { DbService } from '../db/db.service';
import { SettingsDoorService } from '../platform/settings-door.service';
import {
  DATA_GAP_DOMAINS, DATA_GAP_EXPORT_COLUMNS, DATA_GAP_RULE_TYPES, DATA_GAP_SEVERITIES, DATA_GAP_STATUSES,
  csvRow, dataGapActBody, dataGapRuleBody, dataGapScanBody, dataGapsSettingsBody,
} from './data-gaps.rules';

export interface DataGapsSettingsDto {
  enabled: boolean; scheduled_scans: boolean; event_scans: boolean; scan_interval_hours: number;
  notify_assignee: boolean; notify_on_sla_breach: boolean; default_sla_hours: number;
  waiver_max_days: number; snooze_max_days: number; default_assignee_id: string | null;
  domains: string[]; rule_types: string[];
  updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
  domains_catalogue: string[]; rule_types_catalogue: string[];
}
interface PageDto { items: Record<string, unknown>[]; total?: number; limit: number; has_more: boolean; next_cursor: string | null }

/**
 * The complete data_gaps engine (migration 202701021245): rules, findings
 * with lifecycle, asynchronous scans on the one outbox, scheduled and
 * event scans, SLA/waiver/snooze expiry, assignment, deep links, audit,
 * dashboard summary and streaming export. Every write is a database door
 * with permission, version, reason and audit; paging is keyset with no
 * cap on the page size or the total. The AI advisory layer never gates
 * this engine.
 */
@Injectable()
export class DataGapsService extends SettingsDoorService {
  constructor(db: DbService, access: AccessService, stepUp: StepUpService) {
    super(db, access, stepUp);
  }

  /** Page size: a whole number of at least 1, with no upper cap. */
  private limitOf(q: Query): number {
    const raw = oneParam(q, 'limit');
    if (raw === undefined || raw === '') return 50;
    if (!/^[0-9]+$/.test(raw) || Number(raw) < 1) {
      throw problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number of at least 1, with no upper cap.' }]);
    }
    return Number(raw);
  }

  private cursorOf(q: Query): [string | null, string | null] {
    const parts = decodeTypedCursor(oneParam(q, 'cursor'), ['ts', 'uuid']);
    return parts ? [parts[0] ?? null, parts[1] ?? null] : [null, null];
  }

  private page(raw: { items: Record<string, unknown>[]; total?: number; limit: number; has_more: boolean },
               atKey: string): PageDto {
    const items = raw.items.slice(0, raw.limit);
    const last = items[items.length - 1];
    return {
      items, total: raw.total, limit: raw.limit, has_more: raw.has_more,
      next_cursor: raw.has_more && last ? encodeCursor([String(last[atKey]), String(last.id)]) : null,
    };
  }

  private filtersOf(q: Query): Record<string, string> {
    const out: Record<string, string> = {};
    const pick = (key: string, allowed?: readonly string[]) => {
      const v = oneParam(q, key);
      if (v === undefined || v === '') return;
      if (allowed && !allowed.includes(v)) {
        throw problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is one of: ${allowed.join(', ')}.` }]);
      }
      out[key] = v;
    };
    pick('status', DATA_GAP_STATUSES);
    pick('domain', DATA_GAP_DOMAINS);
    pick('rule_type', DATA_GAP_RULE_TYPES);
    pick('severity', DATA_GAP_SEVERITIES);
    pick('assignee_id');
    pick('entity_type');
    pick('entity_id');
    pick('q');
    if (out.assignee_id && !this.isUuid(out.assignee_id)) {
      throw problems.validation([{ path: '/assignee_id', code: 'invalid', message: 'assignee_id is a user id.' }]);
    }
    return out;
  }

  getSettings(): Promise<DataGapsSettingsDto> {
    return this.one(Prisma.sql`SELECT data_gaps_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DataGapsSettingsDto> {
    const { reason, ...body } = this.parseBody(dataGapsSettingsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = this.versionOf(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_data_gaps(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  rules(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT data_gap_rules_list() AS r`);
  }

  async saveRule(auth: AuthContext, id: string | null, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const { reason, ...body } = this.parseBody(dataGapRuleBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = this.versionOf(ifMatch);
    await this.stepUp.require(auth);
    const ruleId = id === null ? null : this.uuidOf(id);
    return this.one(Prisma.sql`SELECT admin_save_data_gap_rule(${ruleId}::uuid, ${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async findings(q: Query): Promise<PageDto> {
    const [created, id] = this.cursorOf(q);
    const raw = await this.one<{ items: Record<string, unknown>[]; total: number; limit: number; has_more: boolean }>(
      Prisma.sql`SELECT data_gap_findings_list(${JSON.stringify(this.filtersOf(q))}::jsonb, ${created}::timestamptz, ${id}::uuid, ${this.limitOf(q)}::int) AS r`);
    return this.page(raw, 'created_at');
  }

  finding(id: string): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT data_gap_finding_get(${this.uuidOf(id)}::uuid) AS r`);
  }

  async act(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const { action, reason, ...body } = this.parseBody(dataGapActBody, raw);
    const etag = this.versionOf(ifMatch);
    if (action === 'waive') await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT data_gap_finding_act(${this.uuidOf(id)}::uuid, ${action}::text, ${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async scans(q: Query): Promise<PageDto> {
    const [queued, id] = this.cursorOf(q);
    const raw = await this.one<{ items: Record<string, unknown>[]; limit: number; has_more: boolean }>(
      Prisma.sql`SELECT data_gap_scans_list(${queued}::timestamptz, ${id}::uuid, ${this.limitOf(q)}::int) AS r`);
    return this.page(raw, 'queued_at');
  }

  async requestScan(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const { reason, trigger, ...scope } = this.parseBody(dataGapScanBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT data_gap_scan_request(${trigger ?? 'manual'}::text, ${JSON.stringify(scope)}::jsonb, ${reason}::text) AS r`);
  }

  summary(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT data_gap_summary() AS r`);
  }

  /**
   * Streaming CSV export: keyset batches until the last page, no cap on
   * the total. Each batch is one door call inside the request transaction.
   */
  async exportCsv(q: Query, write: (chunk: string) => void): Promise<number> {
    const filters = this.filtersOf(q);
    write(DATA_GAP_EXPORT_COLUMNS.join(',') + '\n');
    let created: string | null = null;
    let id: string | null = null;
    let total = 0;
    for (;;) {
      const raw: { items: Record<string, unknown>[]; limit: number; has_more: boolean } = await this.one(
        Prisma.sql`SELECT data_gap_export_batch(${JSON.stringify(filters)}::jsonb, ${created}::timestamptz, ${id}::uuid, ${1000}::int) AS r`);
      const items: Record<string, unknown>[] = raw.items.slice(0, raw.limit);
      for (const row of items) { write(csvRow(row)); total += 1; }
      const last: Record<string, unknown> | undefined = items[items.length - 1];
      if (!raw.has_more || !last) return total;
      created = String(last.created_at);
      id = String(last.id);
    }
  }
}
