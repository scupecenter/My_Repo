import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { PLC32_OPS, runPlc32 } from './plc32.dispatch';
import { Design48SurfaceService } from './surface.service';

const PLC32_ITEMS = ["PLC-074", "PLC-075", "PLC-076", "PLC-077", "PLC-078", "PLC-079", "PLC-080", "PLC-081", "PLC-082", "PLC-083", "PLC-084", "PLC-085", "PLC-086", "PLC-087", "PLC-088", "PLC-089", "PLC-090", "PLC-091", "PLC-092", "PLC-093", "PLC-094", "PLC-095", "PLC-096", "PLC-097", "PLC-098", "PLC-099", "PLC-100", "PLC-101", "PLC-102", "PLC-103", "PLC-104", "PLC-105"] as const;
const PLC32_SETTINGS_KEY = 'ai48.plc32';
const PLC32_DEFAULTS: Record<string, unknown> = { enabled: true, maxCausalDepth: 5, coalesceWindowMinutes: 15, notificationOnce: true, retry: { baseSeconds: 30, maxAttempts: 5, deadLetter: true }, hysteresis: { enterPercent: 100, exitPercent: 90 }, lowRiskAutoEnabled: false, ai: { twoKey: true, internalDraftOnly: true, costLimitPerRun: 0, noTrainingOnCustomerData: true, killSwitch: false }, rateLimits: { perProject: 1000, perUser: 200, perRule: 500 }, emergencyStop: { system: false, project: false, type: false, rule: false }, channels: { web: true, connect: true, mobile: true, email: true, sms: false, whatsapp: false }, hierarchy: ['global', 'tenant', 'project', 'role', 'user'] };
const PLC32_OUT_OF_SCOPE = ['a report definition is not a run and search hides unauthorised rows before counting','one notification per recipient, root event, channel and template; escalation is a new event after SLA only','audit is append-only; a posted finance entry is reversed, never deleted; legal hold blocks deletion','AI proposes only with a source per claim, applies to an internal draft with two keys and authorised acknowledgement, and never approves or activates','approval never activates and expiry is never approval or execution','no external write, no silent baseline change, no silent decision, no partial stage/gate transition','a critical NCR blocks the gate and a version conflict stops the write over a human edit','an emergency stop is fully audited with rollback, compensation and saga for partial failure'] as const;

/**
 * Persisted plc32 surface for PLC-074..PLC-105 (relations, triggers, full automation): stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Plc32Service extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'plc32', route: 'pmo/plc-automation', items: PLC32_ITEMS,
      settingsKey: PLC32_SETTINGS_KEY, defaults: PLC32_DEFAULTS,
      operations: PLC32_OPS, outOfScope: PLC32_OUT_OF_SCOPE, run: runPlc32,
    });
  }
}
