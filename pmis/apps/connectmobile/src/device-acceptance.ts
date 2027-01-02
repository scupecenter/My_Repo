/**
 * MOB-18 — real-device acceptance matrix and scoring.
 *
 * Automated tooling that generates the mandatory real-device test matrix
 * (Android/iOS, low/mid tier, RTL/LTR, slow/offline network, field noise,
 * camera/GPS/microphone, battery/heat, font scaling, screen reader) and
 * scores recorded results. An emulator-only pass can never satisfy the
 * gate: `acceptanceGate` requires signed results from real reference
 * devices. Running this module's tests proves the matrix and scoring —
 * the physical-device acceptance itself remains to be executed and signed.
 */

export interface DeviceProfile {
  deviceId: string;
  platform: 'android' | 'ios';
  tier: 'low' | 'mid';
  /** Emulator results are recorded but never count toward acceptance. */
  realDevice: boolean;
}

export const REFERENCE_DEVICES: DeviceProfile[] = [
  { deviceId: 'android-low', platform: 'android', tier: 'low', realDevice: true },
  { deviceId: 'android-mid', platform: 'android', tier: 'mid', realDevice: true },
  { deviceId: 'ios-mid', platform: 'ios', tier: 'mid', realDevice: true },
  { deviceId: 'ios-low', platform: 'ios', tier: 'low', realDevice: true },
];

export const DEVICE_TEST_DIMENSIONS = [
  'rtl_layout',
  'ltr_layout',
  'slow_network_3g',
  'offline_then_sync',
  'field_noise_voice',
  'camera_capture_qc',
  'gps_location',
  'microphone_dictation',
  'battery_and_heat',
  'font_scaling_200',
  'screen_reader',
  'ask_bottom_sheet_no_occlusion',
  'approval_diff_visible',
  'quiet_hours_notification',
] as const;

export type DeviceTestDimension = (typeof DEVICE_TEST_DIMENSIONS)[number];

export interface DeviceTestCase {
  caseId: string;
  deviceId: string;
  dimension: DeviceTestDimension;
  platform: 'android' | 'ios';
  tier: 'low' | 'mid';
  realDevice: boolean;
}

/** The full mandatory matrix: every reference device × every dimension. */
export function deviceTestMatrix(devices: DeviceProfile[] = REFERENCE_DEVICES): DeviceTestCase[] {
  const cases: DeviceTestCase[] = [];
  for (const d of devices) {
    for (const dimension of DEVICE_TEST_DIMENSIONS) {
      cases.push({
        caseId: `${d.deviceId}:${dimension}`,
        deviceId: d.deviceId,
        dimension,
        platform: d.platform,
        tier: d.tier,
        realDevice: d.realDevice,
      });
    }
  }
  return cases;
}

export interface DeviceTestResult {
  caseId: string;
  outcome: 'pass' | 'fail' | 'blocked';
  /** Who ran it on the physical device and signed the result. */
  signedBy?: string;
  evidenceRef?: string;
}

export interface DeviceAcceptanceVerdict {
  accepted: boolean;
  totalCases: number;
  passedRealDeviceCases: number;
  missingCaseIds: string[];
  failedCaseIds: string[];
  unsignedCaseIds: string[];
  emulatorOnlyCaseIds: string[];
  /** Physical-device acceptance remains outstanding until this is true. */
  realDeviceAcceptanceOutstanding: boolean;
}

/**
 * MOB-18 gate: every matrix case must pass on a real reference device
 * with a signed result and evidence. Emulator passes do not count.
 */
export function deviceAcceptanceGate(
  results: DeviceTestResult[],
  devices: DeviceProfile[] = REFERENCE_DEVICES,
): DeviceAcceptanceVerdict {
  const matrix = deviceTestMatrix(devices);
  const byCase = new Map(results.map((r) => [r.caseId, r]));
  const missing: string[] = [];
  const failed: string[] = [];
  const unsigned: string[] = [];
  const emulatorOnly: string[] = [];
  let passed = 0;
  for (const c of matrix) {
    const r = byCase.get(c.caseId);
    if (!r) {
      missing.push(c.caseId);
      continue;
    }
    if (!c.realDevice) {
      emulatorOnly.push(c.caseId);
      continue;
    }
    if (r.outcome !== 'pass') failed.push(c.caseId);
    else if (!r.signedBy || !r.evidenceRef) unsigned.push(c.caseId);
    else passed++;
  }
  const accepted = missing.length === 0 && failed.length === 0 && unsigned.length === 0 && emulatorOnly.length === 0;
  return {
    accepted,
    totalCases: matrix.length,
    passedRealDeviceCases: passed,
    missingCaseIds: missing,
    failedCaseIds: failed,
    unsignedCaseIds: unsigned,
    emulatorOnlyCaseIds: emulatorOnly,
    realDeviceAcceptanceOutstanding: !accepted,
  };
}

/** Printable run sheet (CSV) a tester fills in on the physical devices. */
export function deviceRunSheetCsv(devices: DeviceProfile[] = REFERENCE_DEVICES): string {
  const rows = ['caseId,deviceId,platform,tier,dimension,outcome,signedBy,evidenceRef'];
  for (const c of deviceTestMatrix(devices)) {
    rows.push(`${c.caseId},${c.deviceId},${c.platform},${c.tier},${c.dimension},,,`);
  }
  return rows.join('\n') + '\n';
}

export interface DeviceRunSheetImport {
  results: DeviceTestResult[];
  errors: string[];
  verdict: DeviceAcceptanceVerdict;
}

/**
 * Import a filled run sheet (the CSV deviceRunSheetCsv prints) back into
 * results and score it. Every row is validated: an unknown case, a bad
 * outcome, a duplicate case or a missing signature/evidence is an error
 * naming the line, never silently dropped. The verdict is the same gate:
 * only signed passes on real reference devices accept.
 */
export function importDeviceRunSheet(
  csv: string,
  devices: DeviceProfile[] = REFERENCE_DEVICES,
): DeviceRunSheetImport {
  const errors: string[] = [];
  const results: DeviceTestResult[] = [];
  const known = new Set(deviceTestMatrix(devices).map((c) => c.caseId));
  const seen = new Set<string>();
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== '');
  const header = lines[0]?.trim();
  if (header !== 'caseId,deviceId,platform,tier,dimension,outcome,signedBy,evidenceRef') {
    errors.push('line 1: header must be the run-sheet header printed by deviceRunSheetCsv');
  }
  lines.slice(1).forEach((line, i) => {
    const at = `line ${i + 2}`;
    const cells = line.split(',').map((c) => c.trim());
    if (cells.length !== 8) {
      errors.push(`${at}: expected 8 columns, got ${cells.length}`);
      return;
    }
    const [caseId, , , , , outcome, signedBy, evidenceRef] = cells as [
      string, string, string, string, string, string, string, string,
    ];
    if (!known.has(caseId)) {
      errors.push(`${at}: unknown case ${caseId}`);
      return;
    }
    if (seen.has(caseId)) {
      errors.push(`${at}: duplicate case ${caseId}`);
      return;
    }
    seen.add(caseId);
    if (outcome !== 'pass' && outcome !== 'fail' && outcome !== 'blocked') {
      errors.push(`${at}: outcome must be pass, fail or blocked (got "${outcome}")`);
      return;
    }
    if (outcome === 'pass' && (!signedBy || !evidenceRef)) {
      errors.push(`${at}: a pass needs signedBy and evidenceRef`);
      return;
    }
    results.push({
      caseId,
      outcome,
      signedBy: signedBy || undefined,
      evidenceRef: evidenceRef || undefined,
    });
  });
  return { results, errors, verdict: deviceAcceptanceGate(results, devices) };
}
