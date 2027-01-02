import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONNECT_MOBILE_MARKETPLACE_CARDS } from '../../connectmobile/src/marketplace';
import { MOBILE_PERF_DEFAULTS } from '../../connectmobile/src/perf';
import { DEFAULT_CONNECT_MOBILE_SETTINGS } from '../../connectmobile/src/settings';
import {
  ATTACHMENT_STATUSES, RAG_VALUES, SEARCH_SCOPE_KINDS,
} from '../../../packages/contracts/src/index';

/** Platform contracts registry (docs/reference/platform-contracts.md): the retained
 * definitions whose consumer is a vendor/native/marketplace surface or a parity twin.
 * These tests pin the values and the twins so a one-sided change fails here. */
const ROOT = join(__dirname, '..', '..', '..');
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), 'utf8');

const REGISTRY_ITEMS = [
  'buildSignedManifest', 'verifyReleaseManifest',
  'CONNECT_MOBILE_MARKETPLACE_CARDS', 'generateDeviceKey', 'EncryptedOfflineStore',
  'resolveMobilePerfSettings', 'skeletonHeightPx', 'classifyConnection',
  'effectiveDebounceMs', 'pickImageWidth', 'imageLoading', 'perfReport',
  'measureRequest', 'RAG_VALUES', 'ATTACHMENT_STATUSES', 'SEARCH_SCOPE_KINDS',
];

describe('platform contracts registry', () => {
  it('documents every retained contract with its surface and owner', () => {
    const doc = read('docs', 'reference', 'platform-contracts.md');
    for (const name of REGISTRY_ITEMS) {
      expect(doc, name).toContain(`### \`${name}\``);
    }
    expect(doc).toContain('Private signing keys never ship to a client');
    expect(doc).toContain('wiring a forced in-app caller');
  });

  it('RAG_VALUES matches the SQL CHECK, contract registry enum and API schema', () => {
    expect(RAG_VALUES).toEqual(['green', 'amber', 'red', 'grey']);
    expect(new Set(RAG_VALUES).size).toBe(RAG_VALUES.length);
    expect(read('db', 'sql', '9931_scoring_engine.sql'))
      .toContain("rag IN ('green', 'amber', 'red', 'grey')");
    expect(read('db', 'sql', '9932_contract_engine.sql'))
      .toContain('"enum":["green","amber","red","grey"]');
    expect(read('apps', 'api', 'src', 'engines', 'engines.schema.ts'))
      .toContain("rag: z.enum(['green', 'amber', 'red', 'grey'])");
  });

  it('ATTACHMENT_STATUSES matches the attachments CHECK', () => {
    expect(ATTACHMENT_STATUSES)
      .toEqual(['quarantined', 'ready', 'rejected', 'expired', 'legal_hold']);
    expect(new Set(ATTACHMENT_STATUSES).size).toBe(ATTACHMENT_STATUSES.length);
    expect(read('db', 'sql', '9934_attachment_engine.sql'))
      .toContain("status IN ('quarantined', 'ready', 'rejected', 'expired', 'legal_hold')");
  });

  it('SEARCH_SCOPE_KINDS matches the API engines schema enum', () => {
    expect(SEARCH_SCOPE_KINDS).toEqual(['global', 'list', 'chat', 'settings', 'mobile']);
    expect(new Set(SEARCH_SCOPE_KINDS).size).toBe(SEARCH_SCOPE_KINDS.length);
    expect(read('apps', 'api', 'src', 'engines', 'engines.schema.ts'))
      .toContain("scope_kind: z.enum(['global', 'list', 'chat', 'settings', 'mobile'])");
  });

  it('marketplace cards match the settings distribution defaults', () => {
    const d = DEFAULT_CONNECT_MOBILE_SETTINGS.distribution;
    const android = CONNECT_MOBILE_MARKETPLACE_CARDS.find((c) => c.platform === 'android');
    const ios = CONNECT_MOBILE_MARKETPLACE_CARDS.find((c) => c.platform === 'ios');
    expect(android?.cardKey).toBe(d.androidCardKey);
    expect(ios?.cardKey).toBe(d.iosCardKey);
    expect(android?.packageTypes).toEqual(d.androidPackageTypes);
    expect(ios?.packageTypes).toEqual(d.iosPackageTypes);
    expect(android?.bundleId).toBe(d.bundleId);
    expect(ios?.bundleId).toBe(d.bundleId);
  });

  it('mobile perf defaults match the web runtime mirror constants', () => {
    const mirror = read('apps', 'web', 'src', 'lib', 'mobilePerf.ts');
    const numericKeys = [
      'searchDebounceMs', 'filterDebounceMs', 'slowNetworkExtraDebounceMs',
      'skeletonRowHeightPx', 'skeletonCardHeightPx', 'skeletonGapPx',
      'skeletonRows', 'skeletonCards', 'requestBudgetP75Ms',
    ] as const;
    for (const key of numericKeys) {
      expect(mirror, key).toContain(`${key}: ${MOBILE_PERF_DEFAULTS[key]}`);
    }
    expect(mirror).toContain(`imageWidths: [${MOBILE_PERF_DEFAULTS.imageWidths.join(', ')}]`);
  });
});
