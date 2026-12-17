import { describe, expect, it } from 'vitest';
import { authenticationOptions, registrationOptions, userHandleOf } from '../src/security/webauthn';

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
