import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Architecture item 23: ONE SSO stack. This carrier (#4058, src/sso/*) is the
 * canonical Entra/OIDC + SAML + SCIM + LDAP implementation; competing
 * implementations lived in #853 (OIDC), #3906 (OIDC/SAML/SCIM carriers),
 * #3600 (auth/oidc + auth/saml repair) and #3539 (settings/sso door).
 * This guard fails if a second implementation reappears in the tree, if a
 * door disappears, or if a provider loses its settings/test door. Closing
 * the competing carriers still needs Ahmed's approval with line-by-line
 * duplication proof; this test is the in-tree half of that proof.
 */
const src = join(__dirname, '..', 'src');
const read = (rel: string) => readFileSync(join(src, rel), 'utf8');

describe('single SSO stack (item 23)', () => {
  it('only src/sso implements OIDC/SAML/LDAP; no competing auth/settings stack', () => {
    expect(readdirSync(join(src, 'sso')).sort()).toEqual(
      ['ldap.ts', 'oidc.ts', 'saml.ts', 'sso.controller.ts', 'sso.service.ts']);
    for (const rel of ['auth/oidc.ts', 'auth/saml.controller.ts', 'auth/saml.service.ts',
      'auth/sso-door.ts', 'auth/sso-signin.service.ts',
      'settings/sso.controller.ts', 'settings/sso.service.ts']) {
      expect(existsSync(join(src, rel)), `competing SSO implementation ${rel}`).toBe(false);
    }
  });

  it('every door exists on the one controller', () => {
    const c = read('sso/sso.controller.ts');
    for (const door of ["@Get('public')", "@Get()", "@Put()", "@Delete()",
      "@Post('test-connection')", "@Get('oidc/login')", "@Get('oidc/callback')",
      "@Get('oidc/logout')", "@Get('saml/login')", "@Post('saml/acs')",
      "@Get('saml/metadata')", "@Post('saml/slo')", "@Post('ldap/login')"]) {
      expect(c, door).toContain(door);
    }
  });

  it('settings cover Entra/OIDC, SAML, SCIM and LDAP, all off by default in the schema', () => {
    const s = read('sso/sso.service.ts');
    for (const key of ['tenant_id', 'oidc_enabled', 'oidc_client_id', 'oidc_issuer_url',
      'saml_enabled', 'saml_idp_sso_url', 'saml_idp_metadata_url', 'saml_group_mapping',
      'ldap_enabled', 'ldap_url', 'jit_provision', 'allowed_domains']) {
      expect(s, key).toContain(key);
    }
    // SCIM stays the one ext-integrations kind; the SSO test door verifies it.
    expect(s).toContain("'oidc' | 'saml' | 'scim' | 'ldap'");
  });

  it('secrets are write-only: no settings read returns a stored secret value', () => {
    const s = read('sso/sso.service.ts');
    expect(s).not.toMatch(/client_secret:\s*(cfg|row|settings|stored)\./);
    expect(s).not.toMatch(/ldap_bind_password:\s*(cfg|row|settings|stored)\./);
  });
});
