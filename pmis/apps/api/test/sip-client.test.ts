import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildSdpOffer, buildSipRequest, buildSipResponse, digestAuthorization,
  digestResponse, isPrivateAddress, parseDigestChallenge, parseSdpMedia,
  parseSipMessage, SipClient, SipListener, RtpSession, encodeMuLaw, decodeMuLaw, encodeALaw, decodeALaw,
} from '../src/integrations/sip-client';

/** Native SIP (999840, package 53): pure message/digest/SDP units plus a
 *  loopback registrar proving REGISTER digest, INVITE/ACK and BYE. */

describe('sip message units', () => {
  it('parses requests and responses with folded headers and body', () => {
    const req = parseSipMessage(
      'INVITE sip:100@example.com SIP/2.0\r\n'
      + 'Via: SIP/2.0/UDP 10.0.0.1:5060;branch=z9hG4bK1\r\n'
      + 'From: <sip:101@example.com>;tag=a\r\n'
      + 'To: <sip:100@example.com>\r\n'
      + 'Call-ID: abc@example.com\r\nCSeq: 1 INVITE\r\n'
      + 'Content-Type: application/sdp\r\nContent-Length: 4\r\n\r\nv=0\r\n')!;
    expect(req.method).toBe('INVITE');
    expect(req.uri).toBe('sip:100@example.com');
    expect(req.headers.get('call-id')).toBe('abc@example.com');
    const res = parseSipMessage(
      'SIP/2.0 401 Unauthorized\r\nWWW-Authenticate: Digest realm="example.com", nonce="n1", qop="auth"\r\n'
      + 'Call-ID: abc@example.com\r\nCSeq: 1 REGISTER\r\nContent-Length: 0\r\n\r\n')!;
    expect(res.status).toBe(401);
    const challenge = parseDigestChallenge(res.headers.get('www-authenticate') ?? '');
    expect(challenge).toEqual({ realm: 'example.com', nonce: 'n1', qop: 'auth', algorithm: 'MD5', opaque: null });
  });

  it('builds digest authorization matching the RFC 3261 example vector', () => {
    // RFC 2617 example: Mufasa / Circle Of Life.
    const response = digestResponse(
      'Mufasa', 'Circle Of Life', 'GET', '/dir/index.html',
      { realm: 'testrealm@host.com', nonce: 'dcd98b7102dd2f0e8b11d0f600bfb0c093', qop: 'auth', algorithm: 'MD5' },
      '0a4f113b', '00000001',
    );
    expect(response).toBe('6629fae49393a05397450978507c4ef1');
    const header = digestAuthorization(
      '100', 'secret', 'REGISTER', 'sip:example.com',
      { realm: 'example.com', nonce: 'n1', qop: 'auth', algorithm: 'MD5' },
    );
    expect(header).toContain('username="100"');
    expect(header).toContain('response="');
    expect(header).not.toContain('secret');
  });

  it('builds and parses SDP offers and classifies private addresses', () => {
    const sdp = buildSdpOffer('203.0.113.7', 4000);
    const media = parseSdpMedia(sdp);
    expect(media.address).toBe('203.0.113.7');
    expect(media.audioPort).toBe(4000);
    expect(media.codecs).toContain('0');
    expect(isPrivateAddress('10.0.0.5')).toBe(true);
    expect(isPrivateAddress('192.168.1.1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('builds requests and responses with exact content length', () => {
    const raw = buildSipRequest('OPTIONS', 'sip:example.com', {
      Via: 'SIP/2.0/UDP 127.0.0.1:5060;branch=z9hG4bKx',
      From: '<sip:100@example.com>;tag=1', To: '<sip:example.com>',
      'Call-ID': 'x@example.com', CSeq: '1 OPTIONS',
    });
    expect(raw).toContain('Content-Length: 0');
    const res = buildSipResponse(parseSipMessage(raw)!, 200, 'OK', { Allow: 'INVITE' });
    expect(parseSipMessage(res)?.status).toBe(200);
  });
});

describe('sip client against a loopback registrar', () => {
  let server: Server;
  let port = 0;
  const seen: string[] = [];
  beforeAll(async () => {
    server = createServer((socket) => {
      socket.setEncoding('utf8');
      let buffer = '';
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        for (;;) {
          const splitAt = buffer.indexOf('\r\n\r\n');
          if (splitAt < 0) return;
          const head = buffer.slice(0, splitAt);
          const length = Number(/^content-length:\s*(\d+)/im.exec(head)?.[1] ?? 0);
          if (buffer.length < splitAt + 4 + length) return;
          const raw = buffer.slice(0, splitAt + 4 + length);
          buffer = buffer.slice(splitAt + 4 + length);
          const parsed = parseSipMessage(raw)!;
          seen.push(parsed.method ?? String(parsed.status));
          const reply = (status: number, reason: string, headers: Record<string, string> = {}, body = '') => {
            socket.write(buildSipResponse(parsed, status, reason, headers, body));
          };
          if (parsed.method === 'REGISTER' && !parsed.headers.get('authorization')) {
            reply(401, 'Unauthorized', {
              'WWW-Authenticate': 'Digest realm="example.com", nonce="testnonce", qop="auth", algorithm=MD5',
            });
          } else if (parsed.method === 'REGISTER') {
            reply(200, 'OK', { Expires: '3600' });
          } else if (parsed.method === 'OPTIONS') {
            reply(200, 'OK', { Allow: 'INVITE, ACK, BYE, CANCEL, OPTIONS' });
          } else if (parsed.method === 'INVITE') {
            reply(180, 'Ringing');
            setTimeout(() => reply(200, 'OK', { 'Content-Type': 'application/sdp' },
              buildSdpOffer('127.0.0.1', 4002)), 20);
          } else if (parsed.method === 'BYE' || parsed.method === 'CANCEL') {
            reply(200, 'OK');
          }
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('registers with digest, probes OPTIONS, invites, ACKs and hangs up with BYE', async () => {
    const client = new SipClient({
      registrar: '127.0.0.1', domain: 'example.com', username: '100',
      password: 'sip-secret', extension: '100', transport: 'tcp',
      port, allowPrivate: true, expiresSeconds: 3600,
    });
    try {
      const registered = await client.register();
      expect(registered.status).toBe(200);
      const options = await client.options();
      expect(options.status).toBe(200);
      expect(options.allow).toContain('INVITE');
      const invited = await client.invite('200', { callerId: '100' });
      expect(invited.status).toBe(200);
      expect(invited.remoteSdp).toContain('m=audio 4002');
      expect(invited.media.audioPort).toBe(4002);
      const bye = await client.bye(invited.callId);
      expect(bye.status).toBe(200);
      expect(seen).toEqual(expect.arrayContaining(['REGISTER', 'OPTIONS', 'INVITE', 'ACK', 'BYE']));
    } finally {
      client.close();
    }
  });

  it('cancels a still-ringing INVITE from the provisional dialog', async () => {
    const ringing: string[] = [];
    const cancelServer = createServer((socket) => {
      socket.setEncoding('utf8');
      let buffer = '';
      let invite: ReturnType<typeof parseSipMessage> = null;
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        for (;;) {
          const splitAt = buffer.indexOf('\r\n\r\n');
          if (splitAt < 0) return;
          const head = buffer.slice(0, splitAt);
          const length = Number(/^content-length:\s*(\d+)/im.exec(head)?.[1] ?? 0);
          if (buffer.length < splitAt + 4 + length) return;
          const raw = buffer.slice(0, splitAt + 4 + length);
          buffer = buffer.slice(splitAt + 4 + length);
          const parsed = parseSipMessage(raw)!;
          ringing.push(parsed.method ?? String(parsed.status));
          if (parsed.method === 'INVITE') {
            invite = parsed;
            socket.write(buildSipResponse(parsed, 180, 'Ringing',
              { To: `${parsed.headers.get('to')};tag=remote1` }));
          } else if (parsed.method === 'CANCEL') {
            socket.write(buildSipResponse(parsed, 200, 'OK'));
            if (invite) {
              socket.write(buildSipResponse(invite, 487, 'Request Terminated',
                { To: `${invite.headers.get('to')};tag=remote1` }));
            }
          } else if (parsed.method === 'ACK') {
            socket.write(buildSipResponse(parsed, 200, 'OK'));
          }
        }
      });
    });
    await new Promise<void>((resolve) => cancelServer.listen(0, '127.0.0.1', resolve));
    const address = cancelServer.address();
    const cancelPort = typeof address === 'object' && address ? address.port : 0;
    const client = new SipClient({
      registrar: '127.0.0.1', domain: 'example.com', username: '100',
      password: 'secret', extension: '100', transport: 'tcp',
      port: cancelPort, allowPrivate: true, expiresSeconds: 3600,
    });
    try {
      let provisional: { callId: string; cseq: number; localTag: string; remoteTag: string; status: number } | null = null;
      const inviting = client.invite('200', {
        callerId: '100',
        onProvisional: (dialog) => { provisional = dialog; },
      });
      for (let i = 0; i < 100 && !provisional; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const provisionalDialog = provisional as { callId: string; cseq: number; localTag: string; remoteTag: string; status: number } | null;
      expect(provisionalDialog?.status).toBe(180);
      const cancelled = await client.cancel(
        provisionalDialog!.callId, '200', provisionalDialog!.cseq,
        provisionalDialog!.localTag, provisionalDialog!.remoteTag);
      expect(cancelled.status).toBe(200);
      const invited = await inviting;
      expect(invited.status).toBe(487);
      for (let i = 0; i < 100 && !ringing.includes('ACK'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(ringing).toEqual(expect.arrayContaining(['INVITE', 'CANCEL', 'ACK']));
    } finally {
      client.close();
      await new Promise<void>((resolve) => cancelServer.close(() => resolve()));
    }
  });

  it('refuses a private registrar without the explicit allow flag', async () => {
    const client = new SipClient({
      registrar: '127.0.0.1', domain: 'example.com', username: '100',
      password: 'sip-secret', extension: '100', transport: 'tcp',
      port, allowPrivate: false, expiresSeconds: 3600,
    });
    await expect(client.register()).rejects.toThrow(/private/);
    client.close();
  });
});

describe('sip listener', () => {
  it('answers OPTIONS and records an inbound INVITE then BYE', async () => {
    const events: string[] = [];
    const listener = new SipListener(
      { port: 0, domain: 'example.com', extension: '100' },
      {
        onInvite: (call) => { events.push(`invite:${call.fromNumber}->${call.toNumber}`); },
        onBye: () => { events.push('bye'); },
        onCancel: () => { events.push('cancel'); },
      });
    await listener.start();
    const port = listener.port();
    const client = new SipClient({
      registrar: '127.0.0.1', domain: 'example.com', username: '200',
      password: 'x', extension: '200', transport: 'tcp',
      port, allowPrivate: true, expiresSeconds: 3600,
    });
    try {
      const options = await client.options();
      expect(options.status).toBe(200);
      const invited = await client.invite('100', { callerId: '200' });
      expect(invited.status).toBe(200);
      const bye = await client.bye(invited.callId);
      expect(bye.status).toBe(200);
      expect(events).toContain('invite:200->100');
      expect(events).toContain('bye');
    } finally {
      client.close();
      await listener.stop();
    }
  });
});

describe('rtp media session', () => {
  it('round-trips G.711 mu-law and A-law', () => {
    const pcm = new Int16Array([0, 1000, -1000, 16000, -16000]);
    const mu = decodeMuLaw(encodeMuLaw(pcm));
    const al = decodeALaw(encodeALaw(pcm));
    expect(Math.abs(mu[0]!)).toBeLessThan(16);
    expect(mu[1]).toBeGreaterThan(800); expect(mu[2]).toBeLessThan(-800);
    expect(al[3]).toBeGreaterThan(12000); expect(al[4]).toBeLessThan(-12000);
  });
  it('binds a real UDP port and packetises audio + DTMF to a peer session', async () => {
    const a = new RtpSession(); const b = new RtpSession();
    const pa = await a.bind('127.0.0.1'); const pb = await b.bind('127.0.0.1');
    expect(pa).toBeGreaterThan(0); expect(pb).toBeGreaterThan(0); expect(pa).not.toBe(pb);
    a.connect('127.0.0.1', pb, ['0']); b.connect('127.0.0.1', pa, ['0']);
    const heard = new Promise<number>((resolve) => { b.onAudio = (pcm) => resolve(pcm.length); });
    const digit = new Promise<string>((resolve) => { b.onDtmf = resolve; });
    expect(a.sendAudio(new Int16Array(320).fill(1000))).toBe(2);
    expect(a.sendDtmf('5')).toBe(true);
    await expect(heard).resolves.toBe(160);
    await expect(digit).resolves.toBe('5');
    expect(b.stats().packetsReceived).toBeGreaterThanOrEqual(2);
    expect(a.stats().localPort).toBe(pa);
    a.close(); b.close();
  });
});
