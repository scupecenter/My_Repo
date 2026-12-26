import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CALL_TEST_MAX_ATTEMPTS, callTestRetryDelayMs, livekitHttpBase, mintCallAdminToken, mintCallToken, shouldRetryCallTest, turnCredential } from '../src/calls/calls.service';

const payloadOf = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));

describe('embedded LiveKit calls (99953)', () => {
  it('mints a room token with the roomJoin grant, signed with the server secret', () => {
    const jwt = mintCallToken('sham-key', 'server-secret', 'call_abc', 'user-1', 'Ahmed');
    const [header, payload, sig] = jwt.split('.');
    expect(sig).toBe(createHmac('sha256', 'server-secret').update(`${header}.${payload}`).digest('base64url'));
    expect(payloadOf(jwt)).toMatchObject({ iss: 'sham-key', sub: 'user-1', video: { roomJoin: true, room: 'call_abc' } });
  });

  it('mints the admin token the connection test presents to RoomService/ListRooms', () => {
    const jwt = mintCallAdminToken('sham-key', 'server-secret');
    expect(payloadOf(jwt)).toMatchObject({ iss: 'sham-key', video: { roomList: true } });
    // A wrong secret produces a different signature: LiveKit refuses it, which the test reports clearly.
    const wrong = mintCallAdminToken('sham-key', 'wrong-secret');
    expect(wrong.split('.')[2]).not.toBe(jwt.split('.')[2]);
  });

  it('derives coturn REST credentials: expiry username, HMAC-SHA1 credential', () => {
    const { username, credential } = turnCredential('turn-secret', 'user-1', 900);
    const [expiry, identity] = username.split(':');
    expect(identity).toBe('user-1');
    expect(Number(expiry)).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(credential).toBe(createHmac('sha1', 'turn-secret').update(username).digest('base64'));
  });

  it('maps the signaling address to the server-API base', () => {
    expect(livekitHttpBase('wss://example.org/livekit')).toBe('https://example.org/livekit');
    expect(livekitHttpBase('ws://livekit:7880/')).toBe('http://livekit:7880');
  });

  it('retries the connection test on transient failures only, with backoff', () => {
    expect(CALL_TEST_MAX_ATTEMPTS).toBe(3);
    expect(shouldRetryCallTest(1, null)).toBe(true);
    expect(shouldRetryCallTest(1, 408)).toBe(true);
    expect(shouldRetryCallTest(2, 429)).toBe(true);
    expect(shouldRetryCallTest(1, 502)).toBe(true);
    expect(shouldRetryCallTest(2, 503)).toBe(true);
    // a refused key pair is reported at once, never retried
    expect(shouldRetryCallTest(1, 401)).toBe(false);
    expect(shouldRetryCallTest(1, 403)).toBe(false);
    expect(shouldRetryCallTest(1, 404)).toBe(false);
    expect(shouldRetryCallTest(3, null)).toBe(false);
    expect(shouldRetryCallTest(3, 503)).toBe(false);
    expect(callTestRetryDelayMs(1)).toBe(400);
    expect(callTestRetryDelayMs(2)).toBe(800);
    expect(callTestRetryDelayMs(9)).toBe(2000);
  });
});
