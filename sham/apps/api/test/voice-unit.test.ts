import { describe, expect, it } from 'vitest';
import { parseRange, sniffAudio } from '../src/voice/voice-sniff';

const pad = (head: Buffer, n = 64): Buffer => Buffer.concat([head, Buffer.alloc(n)]);
const ftyp = (brand: string): Buffer => pad(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from(brand, 'latin1'), Buffer.alloc(4)]));

describe('voice note audio type', () => {
  it('accepts what a phone and a browser record', () => {
    expect(sniffAudio(pad(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])))).toMatchObject({ ok: true, mime: 'audio/webm', ext: 'webm' });
    expect(sniffAudio(ftyp('M4A '))).toMatchObject({ ok: true, mime: 'audio/mp4', ext: 'm4a' });
    expect(sniffAudio(pad(Buffer.from('OggS')))).toMatchObject({ ok: true, ext: 'ogg' });
    expect(sniffAudio(pad(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')])))).toMatchObject({ ok: true, ext: 'wav' });
    expect(sniffAudio(pad(Buffer.from('ID3\x04')))).toMatchObject({ ok: true, ext: 'mp3' });
  });
  it('refuses video, scripts, pictures, executables and short files', () => {
    expect(sniffAudio(pad(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('....V_VP9....')])))).toMatchObject({ ok: false });
    expect(sniffAudio(ftyp('qt  '))).toMatchObject({ ok: false });
    expect(sniffAudio(pad(Buffer.from('<script>alert(1)</script>')))).toMatchObject({ ok: false });
    expect(sniffAudio(pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0])))).toMatchObject({ ok: false });
    expect(sniffAudio(pad(Buffer.from('MZ')))).toMatchObject({ ok: false });
    expect(sniffAudio(Buffer.from('OggS'))).toMatchObject({ ok: false });
  });
});

describe('voice note range requests', () => {
  it('reads one range', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
  });
  it('refuses a bad range', () => {
    expect(parseRange('bytes=100-120', 100)).toBe('invalid');
    expect(parseRange('bytes=9-2', 100)).toBe('invalid');
    expect(parseRange('items=0-1', 100)).toBe('invalid');
    expect(parseRange('bytes=-', 100)).toBe('invalid');
  });
});
