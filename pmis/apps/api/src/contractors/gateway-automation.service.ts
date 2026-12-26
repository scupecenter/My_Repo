import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbDoorService } from '../platform/db-door';
import {
  GATEWAY_SETTING_KEYS, gatewayEchoRefusal, gatewayEventSubject,
  gatewayOccurrenceKey, normalizeGatewaySettings, planGatewayNotices,
  type DueAssignment, type GatewayEvent, type GatewaySettings, type GatewaySubject,
} from './gateway-automation.rules';

/**
 * Contractors/vendors gateway automation (carrier 3): the emitting side.
 *
 * One door out: `automation_emit_event` (4297) — the transactional outbox
 * owns dedupe/echo collapse, ordering, retry and dead-letter for every
 * gateway occurrence, so this service keeps no queue and no dedupe store
 * of its own. Settings are read through the one settings-engine resolve
 * door (`settings_resolve`, registry default last); writing them stays on
 * the settings-engine door in Settings, never here. Reminder/escalation
 * planning is evaluated by the existing Automation Tower scan / daily
 * automation job through `planAndEmit` — no gateway cron exists.
 *
 * Activation lock: while `portal.enabled` is OFF (the shipped default)
 * `emit` is a no-op that writes nothing, and `planAndEmit` plans nothing.
 */
@Injectable()
export class GatewayAutomationService {
  private readonly log = new Logger('GatewayAutomation');

  constructor(private readonly doorSvc: DbDoorService) {}

  /** Effective gateway settings: registry defaults (all OFF) under any admin value. */
  async settings(): Promise<GatewaySettings> {
    const raw: Record<string, unknown> = {};
    for (const [field, key] of Object.entries(GATEWAY_SETTING_KEYS)) {
      try {
        const r = await this.doorSvc.queryRows<{ j: unknown }[]>(
          Prisma.sql`SELECT settings_resolve(${key}::text, NULL::text) AS j`);
        const v = r[0]?.j as { value?: unknown } | unknown;
        raw[field] = (v && typeof v === 'object' && 'value' in (v as object))
          ? (v as { value?: unknown }).value : v;
      } catch {
        /* an undeclared key on a pre-migration database resolves to the shipped default */
      }
    }
    return normalizeGatewaySettings(raw);
  }

  /**
   * Emit ONE gateway occurrence. Echo/unknown/cross-company emits are
   * refused before the door; a repeat of the same occurrence returns the
   * outbox `duplicate` verdict and fires nothing twice. Best-effort by
   * design (4297): a failing flow never fails the emitting write — the
   * outbox row owns the retry.
   */
  async emit(
    event: GatewayEvent,
    subject: GatewaySubject,
    origin = 'contractors_gateway',
  ): Promise<{ status: string; occurrence_key: string }> {
    const occurrence_key = gatewayOccurrenceKey(event, subject);
    const refusal = gatewayEchoRefusal(event, subject, origin);
    if (refusal) return { status: `refused:${refusal}`, occurrence_key };
    const cfg = await this.settings();
    if (!cfg.enabled) return { status: 'off', occurrence_key };
    try {
      const present = await this.doorSvc.queryRows<{ ok: boolean }[]>(
        Prisma.sql`SELECT to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL AS ok`);
      if (!present[0]?.ok) return { status: 'intake_absent', occurrence_key };
      const r = await this.doorSvc.queryRows<{ j: { status?: string } }[]>(
        Prisma.sql`SELECT public.automation_emit_event(
          'contractors_gateway'::text, ${event}::text,
          ${JSON.stringify(gatewayEventSubject(event, subject))}::jsonb,
          ${occurrence_key}::text) AS j`);
      return { status: r[0]?.j?.status ?? 'ok', occurrence_key };
    } catch (e) {
      this.log.warn(`gateway emit ${event} failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      return { status: 'error', occurrence_key };
    }
  }

  /**
   * Reminder/escalation pass for the existing Tower/daily evaluation:
   * plan from the caller's open-assignment rows, emit each planned
   * notice once (occurrence keys make a repeated pass a no-op).
   */
  async planAndEmit(rows: readonly DueAssignment[], todayIso: string) {
    const cfg = await this.settings();
    const planned = planGatewayNotices(rows, todayIso, cfg);
    const results = [];
    for (const n of planned) results.push({ event: n.event, ...(await this.emit(n.event, n.subject)) });
    return { planned: planned.length, results };
  }

  /**
   * Tower read model slice: gateway outbox health from the ONE outbox
   * (no second store). Counts only — no subject payload leaves here.
   */
  async towerSummary(): Promise<{ pending: number; dead: number; done_today: number }> {
    try {
      const r = await this.doorSvc.queryRows<{ pending: number; dead: number; done_today: number }[]>(
        Prisma.sql`
          SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
                 count(*) FILTER (WHERE status = 'dead')::int AS dead,
                 count(*) FILTER (WHERE status = 'done' AND processed_at >= date_trunc('day', now()))::int AS done_today
            FROM public.automation_event_outbox
           WHERE source = 'contractors_gateway'`);
      return r[0] ?? { pending: 0, dead: 0, done_today: 0 };
    } catch {
      return { pending: 0, dead: 0, done_today: 0 };
    }
  }
}
