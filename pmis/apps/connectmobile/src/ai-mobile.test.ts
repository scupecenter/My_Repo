import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyDraftDiff,
  cachedReadBadge,
  captureVerdict,
  deepLinkGate,
  deviceSecurityVerdict,
  mobileApprovalDecision,
  mobileDraftSavePlan,
  mobileNotificationVerdict,
  MOBILE_AI_SURFACE,
  mobileAiSummaryView,
  mobileSpeechSavePlan,
  offlineSyncPlan,
  operationsHandoff,
  operationsProgress,
} from './ai-mobile.js';
import {
  DEVICE_TEST_DIMENSIONS,
  deviceAcceptanceGate,
  deviceRunSheetCsv,
  deviceTestMatrix,
} from './device-acceptance.js';
import { mobileAdminGate, outOfScopeCoverage, outOfScopeNotice, validateMobileAdminLimits } from './surf-admin.js';

describe('MOB-02 mobile writing drafts', () => {
  it('applies accepted Diff hunks only and auto-saves encrypted', () => {
    const r = applyDraftDiff('الموقع جاهز اليوم', [
      { hunkId: 'h1', before: 'جاهز', after: 'مكتمل' },
      { hunkId: 'h2', before: 'اليوم', after: 'غدًا' },
    ], ['h1']);
    assert.equal(r.text, 'الموقع مكتمل اليوم');
    assert.deepEqual(r.applied, ['h1']);
    assert.deepEqual(r.rejected, ['h2']);
    assert.deepEqual(
      mobileDraftSavePlan({ draftId: 'd1', kind: 'edit', text: 'x', storage: 'local_encrypted', synced: false }),
      { saveLocallyEncrypted: true, queueForSync: true, loseOnAppClose: false },
    );
  });
});

describe('MOB-04 capture QC', () => {
  it('flags duplicate/location/time for review, blocks bad files only', () => {
    const v = captureVerdict({
      kind: 'photo', sizeBytes: 1000, mimeType: 'image/jpeg',
      gps: { lat: 32.9, lng: 13.2 }, capturedAt: '2026-12-14T10:00:00Z',
      taskLocation: { lat: 32.0, lng: 13.2 },
      taskWindow: { from: '2026-12-14T08:00:00Z', to: '2026-12-14T09:00:00Z' },
      duplicateOfId: 'p0', maxUploadBytes: 10_000_000,
    });
    assert.equal(v.acceptedForUpload, true);
    assert.deepEqual(v.reviewFlags.sort(), ['duplicate_photo', 'location_mismatch', 'time_outside_task']);
    assert.equal(v.officialBeforeHumanApproval, false);
    const bad = captureVerdict({
      kind: 'document', sizeBytes: 99_000_000, mimeType: 'application/x-msdownload',
      capturedAt: '2026-12-14T10:00:00Z', maxUploadBytes: 10_000_000,
    });
    assert.equal(bad.acceptedForUpload, false);
    assert.deepEqual(bad.blockers.sort(), ['file_too_large', 'unsupported_type']);
  });
});

describe('MOB-09/MOB-10 automation and operations approvals', () => {
  const card = {
    kind: 'automation' as const, title: 'تفعيل', diffSummary: 'قاعدة: إشعار عند التأخير',
    affectedRecords: 12, expiresAt: '2026-12-14T12:00:00Z',
  };
  it('never executes on reject, expiry, incomplete card or no permission', () => {
    const base = { card, decision: 'approve' as const, now: '2026-12-14T11:00:00Z', hasPermission: true };
    assert.deepEqual(mobileApprovalDecision(base), { execute: true });
    assert.equal(mobileApprovalDecision({ ...base, decision: 'reject' }).execute, false);
    assert.equal(mobileApprovalDecision({ ...base, now: '2026-12-14T13:00:00Z' }).execute, false);
    assert.equal(mobileApprovalDecision({ ...base, card: { ...card, diffSummary: ' ' } }).execute, false);
    assert.equal(mobileApprovalDecision({ ...base, hasPermission: false }).execute, false);
  });
  it('hands complex authoring to web with session and reports stop state', () => {
    assert.deepEqual(operationsHandoff({ complexity: 'complex', sessionId: 's1' }),
      { surface: 'web', sessionPreserved: true, sessionId: 's1' });
    const p = operationsProgress([
      { taskId: 't1', status: 'done' }, { taskId: 't2', status: 'blocked' }, { taskId: 't3', status: 'late' },
    ], true);
    assert.deepEqual([p.done, p.late, p.blocked], [1, 1, 1]);
    assert.deepEqual(p.stopReport, { executed: ['t1'], notExecuted: ['t2', 't3'] });
  });
});

describe('MOB-11 offline sync without silent overwrite', () => {
  it('orders by priority and holds version conflicts for review', () => {
    const plan = offlineSyncPlan([
      { itemId: 'a', kind: 'draft', priority: 1, createdAt: '2026-12-14T10:00:00Z', encryptedAtRest: true },
      { itemId: 'b', kind: 'record_edit', priority: 5, createdAt: '2026-12-14T09:00:00Z', baseVersion: '3', encryptedAtRest: true },
      { itemId: 'c', kind: 'photo', priority: 5, createdAt: '2026-12-14T08:00:00Z', encryptedAtRest: true },
    ], { b: '4' });
    assert.deepEqual(plan.order, ['c', 'a']);
    assert.equal(plan.conflicts[0].resolution, 'manual_review');
    assert.equal(plan.silentOverwrite, false);
    assert.deepEqual(plan.report, { willSync: 2, heldForReview: 1 });
  });
  it('badges cached reads with as-of and staleness', () => {
    assert.equal(cachedReadBadge('2026-12-14T10:00:00Z', '2026-12-14T10:10:00Z', 30).stale, false);
    assert.equal(cachedReadBadge('2026-12-14T10:00:00Z', '2026-12-14T12:00:00Z', 30).stale, true);
  });
});

describe('MOB-13 notifications: quiet hours, grouping, lock-screen privacy', () => {
  it('defers non-approvals in quiet hours and hides sensitive content', () => {
    const v = mobileNotificationVerdict({
      kind: 'qc_alert', title: 'عيب في الموقع X', body: 'تفاصيل حساسة', sensitive: true,
      contextRoute: '/sites/x', nowHour: 23, quietHours: { fromHour: 22, toHour: 7 }, groupKey: 'qc',
    });
    assert.equal(v.deliver, 'deferred_quiet_hours');
    assert.ok(!v.lockScreenBody.includes('حساسة'));
    assert.equal(v.openRoute, '/sites/x');
    const approval = mobileNotificationVerdict({
      kind: 'approval', title: 'موافقة', body: 'Diff', sensitive: false,
      contextRoute: '/approvals/1', nowHour: 23, quietHours: { fromHour: 22, toHour: 7 }, groupKey: 'appr',
    });
    assert.equal(approval.deliver, 'now');
  });
});

describe('MOB-16 device and session security', () => {
  it('locks on expiry/biometric and requires re-auth for impactful actions', () => {
    const settings = { appLockEnabled: true, biometricUnlock: true, sessionIdleLockMinutes: 15, reauthForImpactfulActions: true };
    assert.equal(deviceSecurityVerdict({ settings, idleMinutes: 20, biometricPassed: true, reauthenticated: true }).locked, true);
    assert.equal(deviceSecurityVerdict({ settings, idleMinutes: 1, biometricPassed: false, reauthenticated: true }).reason, 'app_lock');
    const ok = deviceSecurityVerdict({ settings, idleMinutes: 1, biometricPassed: true, reauthenticated: false });
    assert.equal(ok.locked, false);
    assert.equal(ok.impactfulActionAllowed, false);
    assert.equal(ok.secretsInLocalStorage, false);
  });
  it('checks permission before a deep link opens its context', () => {
    assert.equal(deepLinkGate({ route: '/sites/x', requiredPermission: 'sites.read', userPermissions: [], authenticated: true }).open, false);
    assert.equal(deepLinkGate({ route: '/sites/x', requiredPermission: 'sites.read', userPermissions: ['sites.read'], authenticated: true }).open, true);
  });
});

describe('SURF-09 Connect Mobile admin surface', () => {
  it('gates by permission, confirms wipe, never exposes record content', () => {
    assert.equal(mobileAdminGate({ action: 'wipe_device', userPermissions: [], confirmed: true }).allowed, false);
    assert.equal(mobileAdminGate({
      action: 'wipe_device', userPermissions: ['connectmobile.admin.devices.wipe'], confirmed: false,
    }).reason, 'wipe_requires_confirmation');
    const ok = mobileAdminGate({
      action: 'list_devices', userPermissions: ['connectmobile.admin.devices.read'], confirmed: true,
    });
    assert.equal(ok.allowed, true);
    assert.equal(ok.exposesRecordContent, false);
    assert.equal(ok.auditRequired, true);
  });
  it('validates admin offline/data limits', () => {
    assert.equal(validateMobileAdminLimits({
      maxOfflineMb: 500, maxQueuedItems: 200, maxPhotoMb: 10, highlySensitiveLocalStorage: 'forbidden',
    }).ok, true);
    assert.equal(validateMobileAdminLimits({
      maxOfflineMb: 99999, maxQueuedItems: 0, maxPhotoMb: 10, highlySensitiveLocalStorage: 'forbidden',
    }).ok, false);
  });
});

describe('SURF-10 out-of-scope declared with an alternative', () => {
  it('covers every registered surface and guides to a safe alternative', () => {
    const surfaces = ['connectmobile.automation', 'connectmobile.ai', 'connectmobile.admin', 'connectmobile.reports'];
    assert.deepEqual(outOfScopeCoverage(surfaces).missing, []);
    const n = outOfScopeNotice('connectmobile.ai');
    assert.ok(n && n.alternativeRoute.length > 0 && n.notDoneAr.length > 0);
    assert.equal(outOfScopeNotice('unknown.surface'), null);
  });
});

describe('MOB-18 real-device acceptance matrix and gate', () => {
  it('builds the full device × dimension matrix and a run sheet', () => {
    const matrix = deviceTestMatrix();
    assert.equal(matrix.length, 4 * DEVICE_TEST_DIMENSIONS.length);
    assert.ok(matrix.every((c) => c.realDevice));
    assert.ok(deviceRunSheetCsv().startsWith('caseId,deviceId,platform,tier,dimension'));
  });
  it('emulator-only or unsigned results never pass; signed real-device passes do', () => {
    const matrix = deviceTestMatrix();
    const empty = deviceAcceptanceGate([]);
    assert.equal(empty.accepted, false);
    assert.equal(empty.realDeviceAcceptanceOutstanding, true);
    assert.equal(empty.missingCaseIds.length, matrix.length);
    const unsigned = deviceAcceptanceGate(matrix.map((c) => ({ caseId: c.caseId, outcome: 'pass' as const })));
    assert.equal(unsigned.accepted, false);
    assert.equal(unsigned.unsignedCaseIds.length, matrix.length);
    const signed = deviceAcceptanceGate(matrix.map((c) => ({
      caseId: c.caseId, outcome: 'pass' as const, signedBy: 'qa', evidenceRef: 'evidence/1',
    })));
    assert.equal(signed.accepted, true);
    assert.equal(signed.passedRealDeviceCases, matrix.length);
  });
});


describe('packages 13/38/43 mobile AI surface', () => {
  it('Ask/speech use the one server engine, OFF by default, can_execute false', () => {
    assert.equal(MOBILE_AI_SURFACE.ask.path, '/ai/ask');
    assert.equal(MOBILE_AI_SURFACE.ask.canExecute, false);
    assert.equal(MOBILE_AI_SURFACE.ask.humanApprovalRequired, true);
    assert.equal(MOBILE_AI_SURFACE.transcribe.path, '/settings/ai/speech/transcribe');
    assert.equal(MOBILE_AI_SURFACE.transcribe.defaultOff, true);
    assert.deepEqual(MOBILE_AI_SURFACE.transcribe.saveTargets, ['meeting_id', 'voice_note_id']);
    assert.equal(MOBILE_AI_SURFACE.providerSettings.secretsOnDevice, false);
    assert.equal(MOBILE_AI_SURFACE.summary.path, '/settings/ai/mobile-summary');
    assert.deepEqual(mobileAiSummaryView({ access: 'read', enabled: true, provider: 'external',
      features: { speech: true, ask: true, draft_text: false },
      has_key: { local: false, external: true } }),
      { access: 'read', enabled: true, provider: 'external',
        featuresOn: ['ask', 'speech'], hasKey: { local: false, external: true } });
    assert.equal(mobileAiSummaryView({}).access, 'off');
    assert.deepEqual(mobileSpeechSavePlan({ meetingId: 'm1' }), { save: false, reason: 'consent_required' });
    assert.deepEqual(mobileSpeechSavePlan({ meetingId: 'm1', consentAllParticipants: true }), { save: true });
    assert.deepEqual(mobileSpeechSavePlan({ voiceNoteId: 'v1' }), { save: true });
  });
});
