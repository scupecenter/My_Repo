import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { PLCEXTERNAL9_OPS, runPlcExternal9 } from './plc-external9.dispatch';
import { Design48SurfaceService } from './surface.service';

const PLCEXTERNAL9_ITEMS = ["PLC-117", "PLC-118", "PLC-119", "PLC-120", "PLC-121", "PLC-122", "PLC-123", "PLC-124", "PLC-125"] as const;
const PLCEXTERNAL9_SETTINGS_KEY = 'ai48.plcExternal9';
const PLCEXTERNAL9_DEFAULTS: Record<string, unknown> = { enabled: false, liveFetch: false, connectors: [], allowances: { confidential: false, personal: false, financial: false, sensitive_location: false }, kill_switches: { global: false, tenant: false, project: false, connector: false, model: false, capability: false }, rate_limit_per_hour: 60, timeout_seconds: 30, cost_cap_per_day: 0 };
const PLCEXTERNAL9_OUT_OF_SCOPE = ["no external write exists; read only (PLC-117)", "a failed or absent source is a labelled gap, never an estimate (PLC-122/125)", "connector keys live in the vault, never in settings or records (PLC-118)", "confidential/personal/financial/sensitive-location never egress by default (PLC-120)", "no training use of external content (PLC-124)"] as const;

/**
 * Persisted PLC external-read surface for PLC-117..125: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48PlcExternal9Service extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'plc-external9', route: 'ai/design48/plc-external9', items: PLCEXTERNAL9_ITEMS,
      settingsKey: PLCEXTERNAL9_SETTINGS_KEY, defaults: PLCEXTERNAL9_DEFAULTS,
      operations: PLCEXTERNAL9_OPS, outOfScope: PLCEXTERNAL9_OUT_OF_SCOPE, run: runPlcExternal9,
    });
  }
}
