import { Injectable } from '@nestjs/common';
import { AccessService } from '../../access/access.service';
import { Design48SurfaceService } from '../../ai-design48/surface.service';
import { DbService } from '../../db/db.service';
import { PLC28_OPS, runPlc28 } from './foundation28.dispatch';
import { PLC28_STORE_CONFIG, Plc28Store } from './persisted';

const PLC28_ITEMS = ["PLC-001", "PLC-002", "PLC-003", "PLC-004", "PLC-005", "PLC-006", "PLC-007", "PLC-008", "PLC-009", "PLC-010", "PLC-011", "PLC-012", "PLC-013", "PLC-014", "PLC-015", "PLC-016", "PLC-017", "PLC-018", "PLC-019", "PLC-020", "PLC-021", "PLC-022", "PLC-023", "PLC-024", "PLC-025", "PLC-026", "PLC-027", "PLC-028"] as const;
export const PLC28_SETTINGS_KEY = 'plc28.foundation';
export const PLC28_DEFAULTS: Record<string, unknown> = { enabled: true, quorumFloor: 2, toleranceFloor: 0, gateDeadlineHours: 72, conditionalPassMaxDays: 30, exceptionMaxDays: 30, overlapAllowed: true, repeatAllowed: true, skipOptionalOnly: true, silenceIsApproval: false, settingsPrecedence: ['global','tenant','project','role','user'], lockedHigherCannotRelax: true, trace: { enabled: true, requireApprovedRequirement: true, requireStageGateWbsTask: true, requireVerifiedEvidence: true, requireAcceptanceDecision: true, evidenceReReviewDays: 14, handoverRequiresOperationsOwner: true, closureRequiresBenefitsFollowUp: true, charterGeneratedOnly: true, notificationChannels: ['in_app','email'], mobileEvidenceCapture: true, aiAskReadOnlyProposal: true } };
const PLC28_OUT_OF_SCOPE = ['no parallel engine and no second decision calculator','no compliance or certification claim for PMI/PMBOK or PRINCE2','operational go-live never substitutes for technical acceptance','a published template is never edited in place','copy/import/export never publishes or activates automatically','a mandatory stage, gate or evidence item is never deleted from the project copy','silence and deadline expiry are never approval','no exception covers safety, mandatory technical acceptance or separation of duties','a gate effect is compensated by a new decision, never by deleting a decision','a mandatory milestone is never verified by its executor alone','older-version evidence or acceptance never counts for a new requirement version','the generated charter is never edited in place; change request then regenerate'] as const;

/**
 * Persisted plc-foundation28 surface for AI-01.05, AI-04.04, AI-11.01, AI-13.04, AI-13.05, SYS-03, SEC-06: stored hierarchical
 * settings, scoped records with links/events/audit, notification outbox and a
 * background trigger tick. Permissions are the real grid (module.action);
 * scope is server-derived in the database doors. No body scope is trusted.
 */
@Injectable()
export class PlcFoundation28Service extends Design48SurfaceService {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      group: 'foundation28', route: 'pmo/plc-foundation', items: PLC28_ITEMS,
      settingsKey: PLC28_SETTINGS_KEY, defaults: PLC28_DEFAULTS,
      operations: PLC28_OPS, outOfScope: PLC28_OUT_OF_SCOPE,
      run: (store, ctx, op, body, settings) => runPlc28(store as Plc28Store, ctx, op, body, settings),
      storeConfig: PLC28_STORE_CONFIG, grantPrefix: 'deliverables',
      tickGrant: 'deliverables.edit',
      tickDetail: 'You need edit on deliverables to run the trigger tick.',
      surfaceLabel: 'plc-foundation28',
    });
  }
}
