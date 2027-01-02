import { Injectable } from '@nestjs/common';
import { AccessService } from '../../access/access.service';
import { Design48SurfaceService } from '../../ai-design48/surface.service';
import { DbService } from '../../db/db.service';
import { PLC15_OPS, runPlc15 } from './surfaces15.dispatch';
import { PLC15_ITEMS, PLC15_STORE_CONFIG, Plc15Store, plc15Module } from './persisted';

const PLC15_SETTINGS_KEY = 'plc15.surfaces';
const PLC15_DEFAULTS: Record<string, unknown> = { retentionDays: 3650, shareLinkMaxHours: 72, offlineDraftMaxHours: 168, metricsExcludeDrafts: true, webhookExternalWrite: false, mobileOfflineDraftOnly: true, settingsPrecedence: ['global','tenant','project','role','user'], lockedHigherCannotRelax: true };
const PLC15_OUT_OF_SCOPE = ['membership never grants gate approval','offline mobile never approves, activates, publishes or decides a gate','a local draft is never sent silently on reconnect','a failed sync item never announces batch success','drafts never enter operational portfolio metrics','no external write in the first release; webhook replay has no duplicate effect','a legal hold blocks destruction even when approved','AI/Ask context is a reference, never a parallel copy of the truth'] as const;

/**
 * Persisted plc-surfaces15 surface for PLC-126..PLC-140: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class PlcSurfaces15Service extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      group: 'surfaces15', route: 'pmo/plc-surfaces', items: PLC15_ITEMS,
      settingsKey: PLC15_SETTINGS_KEY, defaults: PLC15_DEFAULTS,
      operations: PLC15_OPS, outOfScope: PLC15_OUT_OF_SCOPE,
      run: (store, ctx, op, body, settings) => runPlc15(store as Plc15Store, ctx, op, body, settings),
      storeConfig: PLC15_STORE_CONFIG, grantPrefix: 'deliverables',
      tickGrant: 'deliverables.edit',
      tickDetail: 'You need edit on deliverables to run the trigger tick.',
      surfaceLabel: 'plc-surfaces15',
      surfaceExtra: () => ({ itemModules: Object.fromEntries(
        PLC15_ITEMS.map((item) => [item, plc15Module(item)])) }),
    });
  }
}
