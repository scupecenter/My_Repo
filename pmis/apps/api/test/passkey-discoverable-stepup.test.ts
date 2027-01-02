import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { authenticationOptions, registrationOptions, userHandleOf } from '../src/auth/webauthn';

const rp = { rpId: 'example.test', rpName: 'Test', origins: ['https://example.test'] };
const uid = '11111111-2222-3333-4444-555555555555';

describe('passkey discoverable + UV (trust item 22)', () => {
  it('registration requires a resident key and user verification', async () => {
    const o = await registrationOptions(rp, { id: uid, name: 'a@example.test', displayName: 'A' }, []);
    expect(o.authenticatorSelection).toMatchObject({ residentKey: 'required', requireResidentKey: true, userVerification: 'required' });
  });
  it('empty allow list is discoverable; a named list stays scoped; UV always required', async () => {
    const disc = await authenticationOptions(rp, []);
    expect(disc.allowCredentials ?? []).toEqual([]);
    expect(disc.userVerification).toBe('required');
    const scoped = await authenticationOptions(rp, ['cred-1']);
    expect(scoped.allowCredentials).toEqual([{ id: 'cred-1' }]);
  });
  it('user handle round-trips the account id and rejects garbage', () => {
    const handle = Buffer.from(uid, 'utf8').toString('base64url');
    expect(userHandleOf({ response: { userHandle: handle } })).toBe(uid);
    expect(userHandleOf({ response: { userHandle: '!!!' } })).toBeNull();
    expect(userHandleOf({ response: {} })).toBeNull();
  });
});

describe('passkey policy screen doors (12522 gap repair)', () => {
  const root = join(__dirname, '..', '..', '..');
  const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021540_passkey_discoverable_stepup', 'migration.sql'), 'utf8');
  const mirror = readFileSync(join(root, 'db', 'sql', '202701021540_passkey_discoverable_stepup.sql'), 'utf8');
  const svc = readFileSync(join(__dirname, '..', 'src', 'auth', 'passkeys.service.ts'), 'utf8');

  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the policy is declared once in the registry and written/deleted through the one engine doors', () => {
    expect(mig).toContain("'security.passkey_policy'");
    expect(mig).toContain('INSERT INTO public.settings_registry');
    expect(mig).toContain("admin_save_setting('security.passkey_policy', 'global'");
    expect(mig).toContain("admin_delete_setting('security.passkey_policy', 'global'");
    expect(mig).toContain('admin_set_passkey_policy(p_value jsonb, p_reason text, p_version integer)');
    expect(mig).toContain('admin_delete_passkey_policy(p_reason text, p_version integer)');
    expect(mig).toContain('already deleted; the safe defaults apply');
    // user verification can never be weakened from the screen
    expect(mig).toContain("'require_user_verification', true");
  });

  it('grants have no wide select policy and no direct application grant; the doors own them', () => {
    expect(mig).not.toContain('CREATE POLICY rls_select');
    expect(mig).toContain('CREATE POLICY rls_definer ON passkey_stepup_grants TO pmis_definer, pmis_identity_owner, pmis_reset_owner');
    expect(mig).toContain('REVOKE ALL ON public.passkey_stepup_grants FROM pmis_app');
    expect(mig).toContain('REVOKE ALL ON public.passkey_stepup_grants FROM sham_app');
    // the door caps the grant window by the stored policy, not by what the caller asks for
    expect(mig).toContain('least(coalesce(pol, 120), least(900, greatest(30, coalesce(p_seconds, 120))))');
    expect(mig).not.toContain('GRANT SELECT, INSERT, UPDATE ON public.passkey_stepup_grants TO pmis_app');
    expect(svc).toContain('passkey_stepup_grant_create(');
    expect(svc).toContain('passkey_stepup_grant_consume(');
    expect(svc).not.toContain('INSERT INTO passkey_stepup_grants');
    expect(svc).not.toContain('UPDATE passkey_stepup_grants');
  });

  it('removing a passkey ends live sessions and unused grants', () => {
    expect(svc).toContain("revoke_reason = 'passkey removed'");
    expect(svc).toContain('passkey_stepup_grants_revoke(');
  });
});
