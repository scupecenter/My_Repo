import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The interfaces section of the Connect Mobile settings contract lives in
 * three places (connectmobile core, web api copy, API zod contract) plus the
 * settings screen. This test keeps them identical: the marked block must be
 * byte-identical in the two TypeScript copies, the API contract must carry
 * every role, field and default, and the settings screen must offer every
 * field for editing.
 */
const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
const block = (src: string) => {
  const start = src.indexOf('// mobile-role-interfaces:start');
  const end = src.indexOf('// mobile-role-interfaces:end');
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
};

const ROLES = ['field', 'contractor', 'reviewer', 'executive'] as const;
const FIELDS = ['enabled', 'tabOrder', 'startRoute', 'executivePulse', 'geofenceQcEnabled', 'offlineEnabled'] as const;
const STARTS: Record<string, string> = {
  field: '/field', contractor: '/portal', reviewer: '/approvals', executive: '/dashboard',
};

describe('mobile role interfaces contract parity', () => {
  it('the marked block is identical in connectmobile and the web copy', () => {
    const core = read('../connectmobile/src/settings.ts');
    const web = read('src/api/connectMobile.ts');
    expect(block(web)).toBe(block(core));
    for (const src of [core, web]) {
      expect(src).toContain('interfaces: MobileRoleInterfaces;');
      expect(src).toContain('interfaces: structuredClone(DEFAULT_MOBILE_ROLE_INTERFACES),');
      expect(src).toContain('resolveMobileRoleInterfaces(s.interfaces)');
    }
  });

  it('the API zod contract carries every role, field and default start route', () => {
    const api = read('../api/src/connect-mobile/connect-mobile.service.ts');
    expect(api).toContain('interfaces: z.object({');
    for (const role of ROLES) {
      expect(api, role).toContain(`${role}: mobileRoleInterface(`);
      expect(api, role).toContain(`startRoute: '${STARTS[role]}'`);
    }
    for (const field of FIELDS) expect(api, field).toContain(`${field}:`);
    // Off until enabled: every role default carries enabled: false.
    expect(api.match(/enabled: false, tabOrder:/g)).toHaveLength(8);
  });

  it('the settings screen offers every interface field', () => {
    const screen = read('src/pages/settings/ConnectMobileSettings.tsx');
    expect(screen).toContain('"key": "interfaces"');
    for (const role of ROLES) {
      for (const field of FIELDS) {
        expect(screen, `${role}.${field}`).toContain(`"path": "interfaces.${role}.${field}"`);
      }
    }
  });
});
