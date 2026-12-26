import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { CONNECT_OPS, runConnect } from './connect.dispatch';
import { Design48SurfaceService } from './surface.service';

const CONNECT_ITEMS = ["AI-07.01", "AI-07.04", "AI-07.05", "AI-14.06", "MOB-13", "SURF-10"] as const;
const CONNECT_SETTINGS_KEY = 'ai48.connect';
const CONNECT_DEFAULTS: Record<string, unknown> = { requireAllConsent: true, quietHours: { from: '22:00', to: '07:00' }, lockScreenSensitive: false, voices: [{ id: 'ar-formal-1', name: 'Arabic formal', language: 'ar', approvedBy: 'system', synthetic: true }, { id: 'en-formal-1', name: 'English formal', language: 'en', approvedBy: 'system', synthetic: true }] };
const CONNECT_OUT_OF_SCOPE = ["inbound mail is untrusted data and never invokes tools", "no voice cloning of a real person", "no silent delete or archive from triage"] as const;

/**
 * Persisted connect surface for AI-07.01, AI-07.04, AI-07.05, AI-14.06, MOB-13, SURF-10: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48ConnectService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'connect', route: 'ai/design48/connect', items: CONNECT_ITEMS,
      settingsKey: CONNECT_SETTINGS_KEY, defaults: CONNECT_DEFAULTS,
      operations: CONNECT_OPS, outOfScope: CONNECT_OUT_OF_SCOPE, run: runConnect,
    });
  }
}
