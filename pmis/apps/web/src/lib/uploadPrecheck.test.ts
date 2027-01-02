import { describe, expect, it } from 'vitest';
import { checkUpload } from './uploadPrecheck';

const MB = 1024 * 1024;
const f = (name: string, size: number, type = '') => ({ name, size, type });

describe('checkUpload (the one client-side check before sending)', () => {
  it('accepts a file inside the size and format limits', () => {
    expect(checkUpload(f('photo.jpg', 2 * MB, 'image/jpeg'), { maxMb: 20, formats: ['JPG', 'PNG'] })).toEqual({ ok: true });
  });
  it('refuses an empty file before anything else', () => {
    expect(checkUpload(f('photo.jpg', 0), { maxMb: 20, formats: ['jpg'] })).toEqual({ ok: false, code: 'empty' });
  });
  it('refuses a file over the surface size limit, naming the limit', () => {
    expect(checkUpload(f('photo.jpg', 21 * MB), { maxMb: 20 })).toEqual({ ok: false, code: 'too_large', maxMb: 20 });
  });
  it('no client cap when the surface sets none', () => {
    expect(checkUpload(f('big.pdf', 500 * MB), {})).toEqual({ ok: true });
  });
  it('refuses a format outside the allowlist (jpeg counts as jpg)', () => {
    expect(checkUpload(f('scan.jpeg', MB, 'image/jpeg'), { formats: ['jpg'] })).toEqual({ ok: true });
    expect(checkUpload(f('run.exe', MB), { formats: ['jpg', 'pdf'] })).toMatchObject({ ok: false, code: 'format_not_allowed' });
  });
  it('judges an extensionless camera file by its MIME type', () => {
    expect(checkUpload(f('camera-1', MB, 'image/jpeg'), { formats: ['jpg'] })).toEqual({ ok: true });
    expect(checkUpload(f('camera-1', MB, 'image/jpeg'), { formats: ['pdf'] })).toMatchObject({ ok: false, code: 'format_not_allowed' });
  });
});
