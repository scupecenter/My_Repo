import { createServer, type Server } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { ClamdScanner } from '../src/documents/clamav';
import {
  QUARANTINE_DEFAULTS, QuarantineError, isSealed, openBytes, prepareIdentityAsset, quarantineSettings,
  scanBytes, sealBytes, sha256Hex,
} from '../src/documents/quarantine';

/**
 * File protection item 7, operational: held/identity bytes are sealed and really scanned; no verdict is
 * taken from a client. A fake clamd speaking the real INSTREAM protocol gives clean/infected verdicts;
 * the seal opens only with the right key and authenticated data; a logo with EXIF comes back stripped,
 * scanned and sealed, and opens to a clean image.
 */

let server: Server;
let port = 0;

beforeAll(async () => {
  // Minimal clamd: reads zINSTREAM chunks, answers FOUND when the payload carries the EICAR marker text.
  const { createServer: netServer } = await import('node:net');
  const srv = netServer((sock) => {
    const parts: Buffer[] = [];
    sock.on('data', (d: Buffer) => {
      parts.push(d);
      const all = Buffer.concat(parts);
      if (all.includes(Buffer.from([0, 0, 0, 0])) && all.length > 12) {
        const infected = all.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE');
        sock.end(Buffer.from(infected ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0'));
      }
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  server = srv as unknown as Server;
  port = (srv.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const key = randomBytes(32);

describe('quarantine sealing (item 7)', () => {
  it('seals and opens held bytes; the ciphertext carries no plaintext', () => {
    const plain = Buffer.from('held inbound file with GPS 30.03,31.24 and secrets');
    const sealed = sealBytes(key, 'inbound:src:abc', plain);
    expect(isSealed(sealed)).toBe(true);
    expect(sealed.includes('GPS')).toBe(false);
    expect(openBytes(key, 'inbound:src:abc', sealed)).toEqual(plain);
  });

  it('refuses a wrong key, wrong authenticated data and tampered bytes', () => {
    const sealed = sealBytes(key, 'inbound:src:abc', Buffer.from('payload'));
    expect(() => openBytes(randomBytes(32), 'inbound:src:abc', sealed)).toThrow(QuarantineError);
    expect(() => openBytes(key, 'inbound:other:abc', sealed)).toThrow(QuarantineError);
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
    expect(() => openBytes(key, 'inbound:src:abc', tampered)).toThrow(QuarantineError);
  });

  it('reads legacy plaintext rows as they are (pre-item-7)', () => {
    const legacy = Buffer.from('old plain logo bytes');
    expect(isSealed(legacy)).toBe(false);
    expect(openBytes(key, 'ui_asset:logo', legacy)).toEqual(legacy);
  });
});

describe('real scan verdicts (item 7)', () => {
  it('clamd clean and infected verdicts come from the bytes, not a claim', async () => {
    const scanner = new ClamdScanner({ host: '127.0.0.1', port, timeoutMs: 5000 });
    expect(await scanBytes(scanner, Buffer.from('a clean package'))).toEqual({ status: 'clean', signature: null });
    const bad = await scanBytes(scanner, Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'));
    expect(bad.status).toBe('infected');
    if (bad.status === 'infected') expect(bad.signature).toContain('Eicar');
  });

  it('no scanner is unscanned, never a silent pass', async () => {
    const v = await scanBytes(null, Buffer.from('anything'));
    expect(v.status).toBe('unscanned');
  });

  it('the fingerprint is the server hash of the package bytes', () => {
    const pkg = Buffer.from('marketplace package bytes');
    expect(sha256Hex(pkg)).toBe(createHash('sha256').update(pkg).digest('hex'));
  });
});

describe('identity asset preparation (item 7)', () => {
  it('strips EXIF, scans and seals a logo; it opens to a clean image', async () => {
    const plain = await sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 10, g: 120, b: 60 } } }).jpeg().toBuffer();
    const app1Body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from('TestCamGPS-identity', 'latin1')]);
    const app1 = Buffer.alloc(4 + app1Body.length);
    app1[0] = 0xff; app1[1] = 0xe1; app1.writeUInt16BE(app1Body.length + 2, 2); app1Body.copy(app1, 4);
    const withExif = Buffer.concat([plain.subarray(0, 2), app1, plain.subarray(2)]);
    const scanner = new ClamdScanner({ host: '127.0.0.1', port, timeoutMs: 5000 });
    const { stored, scan } = await prepareIdentityAsset(key, 'ui_asset:logo', withExif, 'jpg', scanner, QUARANTINE_DEFAULTS);
    expect(scan.status).toBe('clean');
    expect(isSealed(stored)).toBe(true);
    const opened = openBytes(key, 'ui_asset:logo', stored);
    expect(opened.indexOf('Exif')).toBe(-1);
    expect(opened.includes('TestCamGPS')).toBe(false);
    expect(opened[0]).toBe(0xff);
    expect(opened[1]).toBe(0xd8);
  });

  it('refuses an identity image when the required scan cannot give a verdict', async () => {
    const plain = await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 0, g: 0, b: 0 } } }).png().toBuffer();
    await expect(prepareIdentityAsset(key, 'ui_asset:logo', plain, 'png', null, QUARANTINE_DEFAULTS))
      .rejects.toMatchObject({ code: 'malware_scan_unavailable' });
    const relaxed = quarantineSettings({ identity_scan_required: false });
    const { stored, scan } = await prepareIdentityAsset(key, 'ui_asset:logo', plain, 'png', null, relaxed);
    expect(scan.status).toBe('unscanned');
    expect(isSealed(stored)).toBe(true);
  });

  it('settings default to encrypt + scan + require package scan', () => {
    expect(quarantineSettings(null)).toEqual(QUARANTINE_DEFAULTS);
    expect(QUARANTINE_DEFAULTS.inbound_encrypt_at_rest).toBe(true);
    expect(QUARANTINE_DEFAULTS.inbound_scan_on_receive).toBe(true);
    expect(QUARANTINE_DEFAULTS.marketplace_require_package_scan).toBe(true);
  });
});
