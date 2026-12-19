import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

export interface PmoLedgerSettings { enabled: boolean; require_request: boolean; allow_over_limit: boolean }
export const PMO_LEDGER_DEFAULTS: PmoLedgerSettings = { enabled: false, require_request: true, allow_over_limit: false };
export function normalizePmoLedgerSettings(raw: unknown): PmoLedgerSettings {
  const out = { ...PMO_LEDGER_DEFAULTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === 'boolean') out.enabled = r.enabled;
  if (typeof r.require_request === 'boolean') out.require_request = r.require_request;
  if (typeof r.allow_over_limit === 'boolean') out.allow_over_limit = r.allow_over_limit;
  return out;
}
/** Pure guard, tested: a disbursement never exceeds stock balance or the project ceiling. */
export function disburseRefusal(input: { balance: number; allocatedOut: number; returned: number; limit: number; amount: number; allowOverLimit: boolean }): string | null {
  if (input.amount <= 0) return 'amount_must_be_positive';
  if (input.amount > input.balance) return 'exceeds_pmo_stock';
  if (!input.allowOverLimit && input.allocatedOut - input.returned + input.amount > input.limit) return 'exceeds_project_allocation';
  return null;
}

/**
 * The PMO central hub ledger (PMO cycle): PMO owns one stock of money and vehicles; a project
 * receives only through a request against its allocation ceiling; returns and settlements bring
 * the balance back; reports are derived live by project. Activation-only from Settings > PMO.
 */
@Injectable()
export class PmoLedgerService {
  constructor(private readonly db: DbDoorService) {}

  private requireAdmin(auth: AuthContext) {
    if (!auth.state.isAdmin) throw problems.forbidden('action_forbidden', 'The PMO ledger is System Admin / PMO only.');
  }
  private async settings(): Promise<PmoLedgerSettings> {
    const rows = await this.db.queryRows<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'pmo.ledger'`).catch(() => []);
    return normalizePmoLedgerSettings(rows[0]?.v);
  }
  private async requireEnabled() {
    const cfg = await this.settings();
    if (!cfg.enabled) throw problems.forbidden('action_forbidden', 'The PMO ledger is turned off in Settings > PMO > Ledger.');
    return cfg;
  }

  async status() {
    const accounts = await this.db.queryRows(Prisma.sql`SELECT * FROM pmo_ledger_balances ORDER BY kind, code`).catch(() => []);
    const report = await this.db.queryRows(Prisma.sql`SELECT * FROM pmo_ledger_project_report ORDER BY project_id, kind, code`).catch(() => []);
    const recent = await this.db.queryRows(Prisma.sql`
      SELECT id, account_id, allocation_id, project_id, request_ref, entry_kind, amount, reason, created_at
      FROM pmo_ledger_entries ORDER BY created_at DESC LIMIT 100`).catch(() => []);
    const open = await this.db.queryRows(Prisma.sql`
      SELECT project_id, kind, code, currency, (allocated_out - returned) AS open_amount, remaining
      FROM pmo_ledger_project_report WHERE allocated_out - returned > 0 ORDER BY project_id, kind, code`).catch(() => []);
    return { settings: await this.settings(), accounts, project_report: report, recent_entries: recent, open_by_project: open };
  }

  async saveSettings(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500), settings: z.unknown() }).strict(), raw);
    const cfg = normalizePmoLedgerSettings(b.settings);
    await this.db.execute(Prisma.sql`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('pmo.ledger', ${JSON.stringify(cfg)}::jsonb, ${`PMO ledger setting: ${b.reason}`}, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
    return this.status();
  }

  async createAccount(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth); await this.requireEnabled();
    const b = parse(z.object({
      kind: z.enum(['money', 'vehicle']), code: z.string().trim().min(1).max(80),
      name: z.string().trim().min(1).max(200), currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
    }).strict(), raw);
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      INSERT INTO pmo_ledger_accounts (kind, code, name, currency, created_by)
      VALUES (${b.kind}, ${b.code}, ${b.name}, ${b.currency ?? null}, ${auth.user.id}::uuid)
      ON CONFLICT (kind, code) DO UPDATE SET name = EXCLUDED.name, currency = EXCLUDED.currency, active = true
      RETURNING id, kind, code, name, currency, active`);
    return rows[0];
  }

  async setAllocation(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth); await this.requireEnabled();
    const b = parse(z.object({
      account_id: z.string().uuid(), project_id: z.string().uuid(),
      limit_amount: z.number().min(0), reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      INSERT INTO pmo_project_allocations (account_id, project_id, limit_amount, reason, created_by)
      VALUES (${b.account_id}::uuid, ${b.project_id}::uuid, ${b.limit_amount}, ${b.reason}, ${auth.user.id}::uuid)
      ON CONFLICT (account_id, project_id) DO UPDATE SET limit_amount = EXCLUDED.limit_amount, reason = EXCLUDED.reason, active = true
      RETURNING id, account_id, project_id, limit_amount, active`);
    return rows[0];
  }

  async addEntry(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const cfg = await this.requireEnabled();
    const b = parse(z.object({
      account_id: z.string().uuid(), allocation_id: z.string().uuid().nullable().optional(),
      project_id: z.string().uuid().nullable().optional(), request_ref: z.string().trim().min(1).max(200).nullable().optional(),
      entry_kind: z.enum(['inflow', 'disburse', 'return', 'settle', 'vehicle_out', 'vehicle_in']),
      amount: z.number().positive(), reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    const out = b.entry_kind === 'disburse' || b.entry_kind === 'vehicle_out';
    if (out && cfg.require_request && !b.request_ref) {
      throw problems.badRequest('Allocation to a project goes through a request: request_ref is required.');
    }
    if (out && !b.project_id) throw problems.badRequest('Allocation to a project needs project_id.');
    if (out) {
      const bal = await this.db.queryRows<{ balance: string }[]>(Prisma.sql`
        SELECT balance::text AS balance FROM pmo_ledger_balances WHERE account_id = ${b.account_id}::uuid`).catch(() => []);
      const rep = b.allocation_id ? await this.db.queryRows<{ allocated_out: string; returned: string; limit_amount: string }[]>(Prisma.sql`
        SELECT allocated_out::text, returned::text, limit_amount::text FROM pmo_ledger_project_report
        WHERE project_id = ${b.project_id}::uuid`).catch(() => []) : [];
      const refusal = disburseRefusal({
        balance: Number(bal[0]?.balance ?? 0), allocatedOut: Number(rep[0]?.allocated_out ?? 0),
        returned: Number(rep[0]?.returned ?? 0), limit: Number(rep[0]?.limit_amount ?? 0),
        amount: b.amount, allowOverLimit: cfg.allow_over_limit,
      });
      if (refusal) throw problems.badRequest(`PMO ledger refusal: ${refusal}.`);
    }
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      INSERT INTO pmo_ledger_entries (account_id, allocation_id, project_id, request_ref, entry_kind, amount, reason, actor_id)
      VALUES (${b.account_id}::uuid, ${b.allocation_id ?? null}::uuid, ${b.project_id ?? null}::uuid,
              ${b.request_ref ?? null}, ${b.entry_kind}, ${b.amount}, ${b.reason}, ${auth.user.id}::uuid)
      RETURNING id, account_id, allocation_id, project_id, request_ref, entry_kind, amount, created_at`);
    if (out && b.request_ref) {
      // Handover/disbursement closes the request automatically (Ahmed 08:45): the car officer
      // allocates from PMO stock and hands over, the Financial Officer pays the advance from the
      // PMO ledger — either act closes the request, locks it, reflects in its plan item and
      // notifies the plan engineer. request_ref carries the pmo_requests id.
      const closed = await this.db.queryRows<{ id: string; requester_id: string | null; plan_ref: string | null; kind: string }[]>(Prisma.sql`
        UPDATE pmo_requests SET state = 'closed_pmo', locked = true, updated_at = now()
        WHERE id = ${b.request_ref}::uuid AND state <> 'closed_pmo'
        RETURNING id, requester_id, plan_ref, kind`).catch(() => []);
      if (closed[0]) {
        await this.db.execute(Prisma.sql`
          INSERT INTO pmo_request_events (request_id, to_state, actor_id, note)
          VALUES (${closed[0].id}::uuid, 'closed_pmo', ${auth.user.id}::uuid,
                  ${`Closed automatically by ${b.entry_kind} from PMO central stock; reflected in plan ${closed[0].plan_ref ?? ''}`})`).catch(() => undefined);
        if (closed[0].requester_id) {
          await this.db.queryRows(Prisma.sql`SELECT notify('passkey_revoked', 'user', ${closed[0].requester_id}::uuid,
            ARRAY[${closed[0].requester_id}::uuid], 'PMO request closed',
            ${`${closed[0].kind} request closed after ${b.entry_kind}; plan ${closed[0].plan_ref ?? ''} updated`}, NULL) AS n`).catch(() => []);
        }
      }
    }
    return rows[0];
  }
}
