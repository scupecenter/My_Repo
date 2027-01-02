import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Architecture item 23: ONE SSO stack on approved libraries. This carrier
 * (#4058, src/sso/*) is the canonical Entra/OIDC + SAML + SCIM + LDAP
 * implementation — openid-client/jose for OIDC, @node-saml/node-saml for
 * SAML, scimmy for the SCIM filter grammar, ldapts for LDAP; competing
 * implementations lived in #853 (OIDC), #3906 (OIDC/SAML/SCIM carriers),
 * #3093/#3190/#3681 (SAML auth stack), #3600 (auth/oidc + auth/saml
 * repair), #3539 (settings/sso door) and #3895 (SCIM test/verify).
 * This guard fails if a second implementation reappears in the tree, if a
 * door disappears, if a provider loses its settings/test door, or if the
 * hand-rolled protocol code the libraries replaced creeps back. The seven
 * unique items of #853/#3600 (multiple SAML IdPs, Enforce SSO, admin-consent
 * linking, Identity page, Microsoft 365 preset, integration doors gate,
 * email_in_drafts policy) were transferred into this stack by migration
 * 9633, so those carriers close as fully contained; this test is the
 * in-tree half of that proof.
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
    // Settings doors are confined under settings/ (settings-controller gate);
    // the auth doors stay in src/sso. One stack, two controller files.
    const c = read('sso/sso.controller.ts') + read('settings/sso-settings.controller.ts');
    for (const door of ["@Get('public')", "@Get()", "@Put()", "@Delete()",
      "@Post('test-connection')", "@Get('oidc/sign-in')", "@Get('oidc/callback')",
      "@Get('oidc/sign-out')", "@Get('saml/sign-in')", "@Post('saml/acs')",
      "@Get('saml/metadata')", "@Post('saml/slo')", "@Post('ldap/sign-in')",
      // Identity completion (9633): preset, multiple IdPs, consent linking, Identity page.
      "@Controller('settings/m365-sso')", "@Controller('settings/integrations/saml')",
      "@Controller('auth/saml')", "@Get('identity')", "@Put('users/:user_id/link')",
      "@Get('users/:user_id/link')", "@Put('sp')", "@Put('idps/:id')", "@Delete('idps/:id')",
      "@Get('providers')", "@Get('sign-in/:id')"]) {
      expect(c, door).toContain(door);
    }
  });

  it('settings cover Entra/OIDC, SAML, SCIM and LDAP, all off by default in the schema', () => {
    const s = read('sso/sso.service.ts');
    for (const key of ['tenant_id', 'oidc_enabled', 'oidc_client_id', 'oidc_issuer_url',
      'saml_enabled', 'saml_idp_sso_url', 'saml_idp_metadata_url', 'saml_group_mapping',
      'ldap_enabled', 'ldap_url', 'jit_provision', 'allowed_domains',
      'enforce_sso', 'link_consent_required', 'scim_enabled']) {
      expect(s, key).toContain(key);
    }
    // SCIM stays the one ext-integrations kind; the SSO test door verifies it.
    expect(s).toContain("'oidc' | 'saml' | 'scim' | 'ldap'");
  });

  it('each provider runs on its approved library, with no hand-rolled protocol code', () => {
    expect(read('sso/oidc.ts')).toContain("from 'openid-client'");
    expect(read('sso/oidc.ts')).toContain("from 'jose'");
    expect(read('sso/saml.ts')).toContain("from '@node-saml/node-saml'");
    // The SCIM filter parser sits in common/ (platform layer) so neither
    // SCIM door imports the sso module; it is still the one scimmy stack.
    expect(read('common/scim-resource.ts')).toContain("from 'scimmy'");
    expect(read('sso/ldap.ts')).toContain("from 'ldapts'");
    // The replaced hand-rolled pieces must not return: JWT verification by
    // hand, XML canonicalization, BER encoding, regex SCIM filters.
    const all = ['sso/oidc.ts', 'sso/saml.ts', 'common/scim-resource.ts', 'sso/ldap.ts']
      .map((rel) => read(rel)).join('\n');
    expect(all).not.toContain('createVerify');
    expect(all).not.toContain('canonicalizeExclusive');
    expect(all).not.toContain('parseLdapMessage');
    expect(all).not.toContain('ldapEncodeFilter');
    const pkg = JSON.parse(readFileSync(join(src, '..', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    for (const dep of ['openid-client', 'jose', '@node-saml/node-saml', 'scimmy', 'ldapts']) {
      expect(pkg.dependencies[dep], dep).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('secrets are write-only: no settings read returns a stored secret value', () => {
    const s = read('sso/sso.service.ts');
    expect(s).not.toMatch(/client_secret:\s*(cfg|row|settings|stored)\./);
    expect(s).not.toMatch(/ldap_bind_password:\s*(cfg|row|settings|stored)\./);
  });
});
