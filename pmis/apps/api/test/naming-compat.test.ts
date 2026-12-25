import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEnvWithFallback } from '../src/common/env-fallback';
import { UI_BRANDS, normalizeUiBrand, uiBrandInput } from '../src/platform/ui-identity.service';
import {
  DEFAULT_DISPLAY_NAME,
  ALM_EXPANSION,
  EPM_EXPANSION,
  SYSTEM_COOKIE_PREFIX,
  SYSTEM_ENV_PREFIX,
  SYSTEM_HEADER_PREFIX,
  SYSTEM_IDENTIFIER,
  SYSTEM_STORAGE_PREFIX,
} from '../src/common/system-identifier';

/**
 * Upgrade compatibility of the one identifier family: the code identifier is
 * Sham, the display name is an independent editable setting, and the visible
 * UI design list carries sapphire. Readers accept the alternate names an
 * upgraded install may still carry; new writes carry the canonical prefixes.
 */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('identifier family upgrade compatibility', () => {
  it('one code identifier, one canonical prefix family', () => {
    expect(SYSTEM_IDENTIFIER).toBe('Sham');
    expect(SYSTEM_ENV_PREFIX).toBe('SHAM_');
    expect(SYSTEM_HEADER_PREFIX).toBe('x-sham-');
    expect(SYSTEM_STORAGE_PREFIX).toBe('sham.');
    expect(SYSTEM_COOKIE_PREFIX).toBe('sham_');
    expect(DEFAULT_DISPLAY_NAME).toBe('Sham ALM');
    expect(ALM_EXPANSION).toBe('Asset Lifecycle Management (ALM)');
    // Deprecated alias: existing imports keep compiling, ALM wording only.
    expect(EPM_EXPANSION).toBe(ALM_EXPANSION);
    expect(read('packages/contracts/src/shared/system-identifier.ts'))
      .toBe(read('apps/api/src/common/system-identifier.ts'));
  });

  it('environment reads the canonical name first and the alternate name on upgrade', () => {
    expect(readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY', { PMIS_CONTEXT_KEY: 'a' })).toBe('a');
    expect(readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY', { SHAM_CONTEXT_KEY: 'b', PMIS_CONTEXT_KEY: 'a' })).toBe('b');
    expect(readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY', {})).toBeUndefined();
  });

  it('cookies and headers read both names and write the canonical name', () => {
    const session = read('apps/api/src/auth/session.service.ts');
    expect(session).toContain("COOKIE_NAME = 'sham_session'");
    expect(session).toContain("LEGACY_COOKIE_NAME = 'pmis_session'");
    const guard = read('apps/api/src/auth/session.guard.ts');
    expect(guard).toContain('parseCookie(req.headers.cookie, COOKIE_NAME) ?? parseCookie(req.headers.cookie, LEGACY_COOKIE_NAME)');
    expect(guard).toContain("req.header('x-sham-live') ?? req.header('x-pmis-live')");
    expect(guard).toContain("req.header('x-sham-screen') ?? req.header('x-pmis-screen')");
    const device = read('apps/api/src/auth/new-device.service.ts');
    expect(device).toContain("DEVICE_COOKIE = 'sham_dev'");
    expect(device).toContain('parseCookie(req.headers.cookie, DEVICE_COOKIE) ?? parseCookie(req.headers.cookie, LEGACY_DEVICE_COOKIE)');
    const outbound = read('apps/api/src/integrations/outbound.service.ts');
    expect(outbound).toContain('"x-sham-timestamp"');
    expect(outbound).not.toContain('"x-gsdn-timestamp"');
    const inbound = read('apps/api/src/integrations/inbound.service.ts');
    expect(inbound).toContain('h("x-sham-key") ?? h("x-gsdn-key")');
  });

  it('the visible design list carries sapphire and an upgraded value reads as the same design', () => {
    expect(UI_BRANDS).toEqual(['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon']);
    expect(normalizeUiBrand('sham')).toBe('sapphire');
    expect(normalizeUiBrand('primer')).toBe('carbon');
    expect(uiBrandInput.parse('primer')).toBe('carbon');
    expect(normalizeUiBrand('sapphire')).toBe('sapphire');
    expect(normalizeUiBrand('neon')).toBeNull();
    expect(uiBrandInput.parse('sham')).toBe('sapphire');
  });

  it('forward migrations with byte-identical mirrors and reservation rows', () => {
    const product = read('db/sql/9730_product_name_default.sql');
    expect(read('apps/api/prisma/migrations/9730_product_name_default/migration.sql')).toBe(product);
    expect(product).toContain("value ->> 'name' = 'Sham PMIS'");
    expect(product).toContain("d constant text := 'Sham EPM'");
    const brand = read('db/sql/9731_ui_brand_sapphire.sql');
    expect(read('apps/api/prisma/migrations/9731_ui_brand_sapphire/migration.sql')).toBe(brand);
    expect(brand).toContain("SET ui_brand = 'sapphire'");
    expect(brand).toContain("ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'primer']");
    const registry = read('docs/reference/migration-reservations.md');
    expect(registry).toContain('| 9730 | product_name_default |');
    const alm = read('db/sql/999730_product_name_alm_default.sql');
    expect(read('apps/api/prisma/migrations/999730_product_name_alm_default/migration.sql')).toBe(alm);
    expect(alm).toContain("d constant text := 'Sham ALM'");
    expect(alm).toContain("'Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace'");
    expect(alm).not.toContain('DROP TRIGGER');
    expect(registry).toContain('| 999730 | product_name_alm_default |');
    // 999688 (folded from #4469) moves the ui.product_name default to Sham
    // ALM without touching 9730: former defaults read as the new default, a
    // custom name is kept, and no guard trigger is dropped.
    const alm688 = read('db/sql/999688_product_name_alm_default.sql');
    expect(read('apps/api/prisma/migrations/999688_product_name_alm_default/migration.sql')).toBe(alm688);
    expect(alm688).toContain("d constant text := 'Sham ALM'");
    expect(alm688).toContain("n IN ('Sham EPM', 'Sham PMIS', 'Telecom Site Delivery Workspace')");
    expect(alm688).not.toContain('DROP TRIGGER');
    expect(registry).toContain('| 999688 | product_name_alm_default |');
    expect(registry).toContain('| 9731 | ui_brand_sapphire |');
    const carbon = read('db/sql/9982_ui_brand_carbon.sql');
    expect(read('apps/api/prisma/migrations/9982_ui_brand_carbon/migration.sql')).toBe(carbon);
    expect(carbon).toContain("SET ui_brand = 'carbon'");
    expect(carbon).toContain("ARRAY['current', 'sapphire', 'executive', 'field', 'obsidian', 'sahara', 'carbon']");
    expect(registry).toContain('| 9982 | ui_brand_carbon |');
  });
});
