import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../src/config/config';
import type { DbService } from '../src/db/db.service';
import { SESSION_DEVICE_COOKIE, SessionService } from '../src/auth/session.service';
import type { Response } from 'express';

const token = 'a'.repeat(43);
function setup(overrides: Record<string, unknown> = {}) {
  const row = { id: 'session', valid: true, revoked: false, device_bound: true, user_id: 'user', employee_id: null, ...overrides };
  const query = vi.fn().mockResolvedValue([row]);
  const service = new SessionService({ client: { $queryRaw: query } } as unknown as DbService, { contextKey: '11'.repeat(32), cookieSecure: true } as AppConfig);
  return { service, query };
}

describe('optional browser session binding', () => {
  it('mints a separate secure HttpOnly cookie and accepts only the right proof on HTTP loads', async () => {
    const { service } = setup();
    const cookie = vi.fn();
    service.setCookie({ cookie } as unknown as Response, token);
    const call = cookie.mock.calls.find((c) => c[0] === SESSION_DEVICE_COOKIE)!;
    expect(call[1]).not.toBe(token);
    expect(call[2]).toMatchObject({ httpOnly: true, secure: true, sameSite: 'strict', path: '/api' });
    expect(await service.load(token, undefined, call[1])).not.toBeNull();
    expect(await service.load(token, undefined, null)).toBeNull();
    expect(await service.load(token, undefined, 'wrong')).toBeNull();
    expect(await service.load('b'.repeat(43), undefined, call[1])).toBeNull();
  });
  it('keeps existing unbound sessions usable without the cookie', async () => {
    const { service } = setup({ device_bound: false });
    expect(await service.load(token, undefined, null)).not.toBeNull();
  });
  it('gives a replaced session a specific signed-out notice without returning user data', async () => {
    const { service } = setup({ valid: false, revoked: true, revoke_reason: 'session_limit_replaced' });
    await expect(service.load(token, undefined, null)).rejects.toMatchObject({ code: 'unauthenticated', opts: { extra: { session_reason: 'session_limit_replaced' } } });
  });
  it('does not query for a malformed token', async () => {
    const { service, query } = setup();
    expect(await service.load('bad', undefined, null)).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
});
