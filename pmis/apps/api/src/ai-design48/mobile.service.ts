import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { MOBILE_OPS, runMobile } from './mobile.dispatch';
import { Design48SurfaceService } from './surface.service';

const MOBILE_ITEMS = ["MOB-01", "MOB-02", "MOB-03", "MOB-04", "MOB-05", "MOB-06", "MOB-07", "MOB-08", "MOB-09", "MOB-10", "MOB-11", "MOB-12", "MOB-14", "MOB-15", "MOB-16", "MOB-17", "MOB-18", "SURF-09", "AI-14.01", "AI-14.02", "AI-14.03", "AI-14.04", "AI-14.05", "AI-14.07", "AI-14.08", "AI-14.09", "AI-14.10"] as const;
const MOBILE_SETTINGS_KEY = 'ai48.mobile';
const MOBILE_DEFAULTS: Record<string, unknown> = { appLock: true, biometric: true, sessionMinutes: 480, offlineMaxDrafts: 100, quietHours: { from: '22:00', to: '07:00' }, lockScreenSensitive: false, voiceEnabled: true, voiceConfidenceThreshold: 0.7, voiceConfirmPhrase: 'confirm',
  voiceDialects: ['ar-LY', 'ar-EG', 'ar-SA', 'ar-MSA', 'en'], voiceNoiseWarnDb: 70, voiceRate: 1,
  voiceRawRetentionDays: 0, voiceProvider: 'local', voiceHighlySensitiveLocalOnly: true,
  voiceSurfaces: ['ask', 'report-center', 'record', 'connect', 'mobile'],
  quickAccessEntry: 'bottom-nav', quickAccessHideable: true, dataSaver: false,
  deviceMaxBytes: 50000000, deviceMaxItems: 500, deviceExpiryDays: 30, allowHighlySensitiveLocal: false,
  recordQcRequiredFields: ['title'], reportShareRoles: [],
  mobileCapabilities: ['ask', 'voice', 'camera', 'location', 'microphone', 'offline', 'notifications'],
  language: 'ar', dialect: 'ar-LY' };
const MOBILE_OUT_OF_SCOPE = ["mobile writes are diffs that need approval", "no device wipe without a second approval", "no acceptance by emulator alone for MOB-18", "no hidden listening and no always-on wake word", "voice writes need explicit confirmation and the normal approval gate", "highly-sensitive voice is local-only or denied"] as const;

/**
 * Persisted mobile surface for MOB-02, MOB-04, MOB-09, MOB-10, MOB-11, MOB-16, MOB-18, SURF-09 on the one
 * shared Design48SurfaceService owner: stored hierarchical settings,
 * scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class Design48MobileService extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      governanceLayer: true,
      group: 'mobile', route: 'ai/design48/mobile', items: MOBILE_ITEMS,
      settingsKey: MOBILE_SETTINGS_KEY, defaults: MOBILE_DEFAULTS,
      operations: MOBILE_OPS, outOfScope: MOBILE_OUT_OF_SCOPE, run: runMobile,
    });
  }
}
