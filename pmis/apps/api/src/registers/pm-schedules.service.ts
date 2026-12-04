import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { ProblemException, problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { APP_CONFIG, AppConfig } from "../config/config";
import { applyContext, jobContext } from "../logs/context";
import { pmAutoPutSchema, pmAutoNotifyPutSchema, pmSchedulesPutSchema } from "./pm-schedules.schema";
import { RegistersService } from "./registers.service";

interface Sched {
  id: string;
  register_key: string;
  site_id?: string;
  record_type?: string;
  data: Record<string, unknown>;
  next_due: string;
  active?: boolean;
  owner_id?: string | null;
  after_close_days?: number | null;
  last_record_id?: string;
  [k: string]: unknown;
}
interface PmJson {
  version: number;
  schedules: Sched[];
  updated_at: string | null;
  updated_by: string | null;
  today: string;
  catalogue: unknown;
}

/**
 * Recurring preventive-maintenance schedules (contract 0.15.161). They create DRAFTS only: nothing is created by a timer. A person presses "Create draft"
 * on a due schedule and the draft is saved through the register's own create path as that person (RegistersService.create: the register's rights,
 * region rules and field rules apply unchanged; the record starts in entry and goes through the normal review and approval). The list shows a caller only
 * the schedules of registers the caller may view. The write of the schedules needs admin.settings edit for all regions (admin_save_pm_schedules).
 */
/** Placeholders in the text values of a schedule template: {site} the site code, {date} the day the draft is made, {owner} the person it is made as. */
export function fillTemplate(data: Record<string, unknown>, ctx: { site: string; date: string; owner: string }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data ?? {})) out[k] = typeof v === "string" ? v.replace(/\{site\}/g, ctx.site).replace(/\{date\}/g, ctx.date).replace(/\{owner\}/g, ctx.owner) : v;
  return out;
}

@Injectable()
export class PmSchedulesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("PmSchedules");
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<number> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.runTimer(), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Schedules with `after_close_days` (migration 1474): waiting while the last draft is open, due from the closing day plus the days. */
  private async gates(): Promise<Record<string, { waiting: boolean; due_from: string | null; due_now: boolean }>> {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, { waiting: boolean; due_from: string | null; due_now: boolean }> }[]>`SELECT pm_schedule_gates_json() AS j`;
    return r[0]?.j ?? {};
  }

  private async ctxFor(s: Sched, ownerId: string, today: string): Promise<{ site: string; date: string; owner: string }> {
    const site = s.site_id ? await this.db.tx.$queryRaw<{ c: string }[]>`SELECT site_code AS c FROM sites WHERE id = ${s.site_id}::uuid` : [];
    const own = await this.db.tx.$queryRaw<{ n: string }[]>`SELECT display_name AS n FROM users WHERE id = ${ownerId}::uuid`;
    return { site: site[0]?.c ?? "", date: today, owner: own[0]?.n ?? "" };
  }

  /** GET /settings/pm-schedules/auto: the system switch of the timer (migration 1455). Read by any signed-in person. */
  async autoGet() {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number } }[]>`SELECT pm_auto_json() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/pm-schedules/auto: the database checks the System Admin right, the reason and the version, and audits the change. */
  async autoPut(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(pmAutoPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number } }[]>`
      SELECT admin_save_pm_auto(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/pm-schedules/auto-notify: the notices switch (migration 1472). The version is the one of pm.auto_notify (`notify_version`). */
  async autoNotifyPut(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(pmAutoNotifyPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number; notify_version: number } }[]>`
      SELECT admin_save_pm_auto_notify(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`;
    return r[0]!.j;
  }

  /**
   * The hourly timer (migration 1455). Only while the system switch is ON. For each due, active schedule that has an owner it opens a transaction as the owner
   * (via = job, no session): the register's rights, region rules and field rules are derived live for that person, exactly as for their own request, and the
   * draft is saved through the register's own save function. If that fails (the owner may no longer create there) nothing is created, the schedule records a
   * skipped run and moves on. One draft per schedule per run. Returns the drafts created. Never throws.
   */
  runTimer(): Promise<number> {
    if (this.inflight) return this.inflight;
    const p = this.timerStep().catch((e) => { this.log.warn(`pm timer: ${e instanceof Error ? e.message : String(e)}`); return 0; }).finally(() => { this.inflight = null; });
    this.inflight = p;
    return p;
  }

  private async timerStep(): Promise<number> {
    const due = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("pm_schedules"));
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('pmis.pm_schedules')) AS ok`;
      if (!lock[0]?.ok) return [] as Sched[];
      const on = (await tx.$queryRaw<{ j: { enabled: boolean } }[]>`SELECT pm_auto_json() AS j`)[0]?.j.enabled === true;
      if (!on) return [] as Sched[];
      const cur = (await tx.$queryRaw<{ j: PmJson }[]>`SELECT pm_schedules_json() AS j`)[0]!.j;
      const gates = (await tx.$queryRaw<{ j: Record<string, { due_now: boolean }> }[]>`SELECT pm_schedule_gates_json() AS j`)[0]?.j ?? {};
      return cur.schedules.filter((s) => s.active !== false && !!s.owner_id && (gates[s.id] ? gates[s.id]!.due_now : s.next_due <= cur.today)).map((s) => ({ ...s, __today: cur.today }));
    }, { maxWait: 10_000, timeout: 30_000 });
    let made = 0;
    for (const s of due) {
      try {
        const ok = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, { ...jobContext("pm_schedules"), userId: s.owner_id as string });
          return this.db.runIn(tx, async () => {
            // no session: the register save reads only the user id of the actor
            const auth = { user: { id: s.owner_id } } as unknown as AuthContext;
            let recId: string | null = null;
            const data = fillTemplate(s.data ?? {}, await this.ctxFor(s, s.owner_id as string, (s as Sched & { __today?: string }).__today ?? ""));
            await this.db.tx.$executeRaw`SAVEPOINT pm_timer`;
            try {
              recId = await this.registers.call<string>(
                auth,
                Prisma.sql`SELECT reg_save_record(${s.register_key}::text, NULL::uuid, NULL::int, ${s.site_id ?? null}::uuid, ${s.record_type ?? null}::text, ${JSON.stringify(data)}::jsonb,
                  NULL::jsonb, NULL::uuid, false)::text AS r`,
              );
              await this.db.tx.$executeRaw`RELEASE SAVEPOINT pm_timer`;
            } catch {
              await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT pm_timer`;
              recId = null;
            }
            await this.db.tx.$queryRaw`SELECT pm_schedule_mark_generated(${s.id}::text, ${recId}::uuid)`;
            return recId !== null;
          });
        }, { maxWait: 10_000, timeout: 60_000 });
        if (ok) made += 1;
      } catch (e) {
        this.log.warn(`pm timer ${s.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return made;
  }

  private async dto(j: PmJson, visible: Set<string> | null) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "" };
    }
    const shown = visible ? j.schedules.filter((s) => visible.has(s.register_key)) : j.schedules;
    const owners = [...new Set(shown.map((s) => s.owner_id).filter((x): x is string => !!x))];
    const names = new Map<string, string>();
    for (const o of owners) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>`SELECT display_name FROM users WHERE id = ${o}::uuid`;
      names.set(o, u[0]?.display_name ?? "");
    }
    const siteIds = [...new Set(shown.map((s) => s.site_id).filter((x): x is string => !!x))];
    const merged = new Set<string>();
    for (const sid of siteIds) {
      const m = await this.db.tx.$queryRaw<{ x: boolean }[]>`SELECT (merged_into_site_id IS NOT NULL) AS x FROM sites WHERE id = ${sid}::uuid`;
      if (m[0]?.x) merged.add(sid);
    }
    const gate = await this.gates();
    const schedules = shown.map((s) => ({ ...s, ...(gate[s.id] ?? {}), ...(s.owner_id ? { owner_name: names.get(s.owner_id) ?? "" } : {}), ...(s.site_id && merged.has(s.site_id) ? { site_merged: true } : {}) }));
    return { version: j.version, schedules, today: j.today, catalogue: j.catalogue, updated_at: j.updated_at, updated_by };
  }

  /** The register keys the caller may view, or null for an administrator who may edit the settings (sees every schedule). */
  private async visibleKeys(auth: AuthContext): Promise<Set<string> | null> {
    if (await this.access.hasGrant(auth, "admin.settings", "edit")) return null;
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>`
      SELECT register_key, module_key FROM register_definitions WHERE is_active AND enabled`;
    const out = new Set<string>();
    for (const d of defs) if (await this.access.hasGrant(auth, d.module_key, "view")) out.add(d.register_key);
    return out;
  }

  /** GET /settings/pm-schedules */
  async get(auth: AuthContext) {
    const visible = await this.visibleKeys(auth);
    const r = await this.db.tx.$queryRaw<{ j: PmJson }[]>`SELECT pm_schedules_json() AS j`;
    return this.dto(r[0]!.j, visible);
  }

  /** PUT /settings/pm-schedules */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(pmSchedulesPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: PmJson }[]>`
      SELECT admin_save_pm_schedules(${JSON.stringify({ schedules: b.schedules })}::jsonb, ${b.reason}::text, ${version}::int) AS j`;
    return this.dto(r[0]!.j, null);
  }

  /** POST /pm-schedules/{id}/generate: one draft record as the caller, then the next due date moves on. */
  async generate(auth: AuthContext, id: string) {
    const visible = await this.visibleKeys(auth);
    const cur = (await this.db.tx.$queryRaw<{ j: PmJson }[]>`SELECT pm_schedules_json() AS j`)[0]!.j;
    const s = cur.schedules.find((x) => x.id === id);
    if (!s || (visible && !visible.has(s.register_key))) throw problems.notFound();
    if (s.active === false) throw new ProblemException(409, "invalid_transition", { detail: "This schedule is switched off." });
    const gate = (await this.gates())[id];
    if (gate ? !gate.due_now : s.next_due > cur.today) throw new ProblemException(409, "invalid_transition", { detail: gate?.waiting && !gate.due_from ? "Waiting for the previous draft to be closed." : "This schedule is not due yet." });
    const rec = await this.registers.create(auth, s.register_key, {
      ...(s.site_id ? { site_id: s.site_id } : {}),
      ...(s.record_type ? { record_type: s.record_type } : {}),
      data: fillTemplate(s.data ?? {}, await this.ctxFor(s, auth.user.id, cur.today)),
    });
    const recId = String(rec.id);
    const after = (await this.db.tx.$queryRaw<{ j: PmJson }[]>`SELECT pm_schedule_mark_generated(${id}::text, ${recId}::uuid) AS j`)[0]!.j;
    const next = after.schedules.find((x) => x.id === id);
    return { record_id: recId, register_key: s.register_key, next_due: next?.next_due ?? null };
  }
}
