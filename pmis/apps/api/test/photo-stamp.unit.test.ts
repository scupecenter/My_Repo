import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { burnStamp, stampSvg, stampTexts, stampTime } from '../src/media/photo-stamp';

/** N-132: the pure part of the photo stamp (no database): which lines print, where they sit, and that the copy keeps the size and type of the photo. */
const facts = { site_name: 'Site A', site_code: 'TRP-0001', lat: 32.9, lon: 13.18, at: new Date('2026-12-02T14:08:00Z'), accuracy_m: 7.4, uploader: 'Ali', task: 'Photos' };

describe('photo stamp', () => {
  it('prints the chosen lines in the chosen order and leaves out a line with no value', () => {
    expect(stampTexts(['site_code', 'date_time'], facts)).toEqual(['TRP-0001', '2026-12-02 16:08']);
    expect(stampTexts(['coordinates', 'gps_accuracy'], facts)).toEqual(['32.900000, 13.180000', 'GPS \u00B17 m']);
    expect(stampTexts(['coordinates', 'gps_accuracy', 'task'], { ...facts, lat: null, lon: null, accuracy_m: null })).toEqual(['Photos']);
  });
  it('reads the time in Africa/Tripoli', () => { expect(stampTime(new Date('2026-06-01T22:30:00Z'))).toBe('2026-06-02 00:30'); });
  it('puts the text in the chosen corner, transparent, with no background box', () => {
    const svg = stampSvg(['a', 'b'], 'top_right', 1000, 800);
    expect(svg).toContain('text-anchor="end"');
    expect(svg).not.toContain('<rect');
    expect(stampSvg(['a'], 'bottom_left', 1000, 800)).toContain('text-anchor="start"');
    expect(stampSvg(['<x>'], 'top_left', 100, 100)).toContain('&lt;x&gt;');
  });
  it('burns a copy that keeps the size and type, and refuses bytes that are not an image', async () => {
    const src = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#556' } }).jpeg().toBuffer();
    const out = await burnStamp(src, 'image/jpeg', ['TRP-0001'], 'bottom_left');
    expect(out).not.toBeNull();
    const m = await sharp(out!.buffer).metadata();
    expect([m.width, m.height, m.format]).toEqual([640, 480, 'jpeg']);
    expect(out!.buffer.equals(src)).toBe(false);
    expect(await burnStamp(Buffer.from('not an image'), 'image/jpeg', ['x'], 'top_left')).toBeNull();
    expect(await burnStamp(src, 'image/jpeg', [], 'top_left')).toBeNull();
  });
});

describe('photo stamp, Arabic site name', () => {
  it('prints the Arabic site name as its own line and leaves it out when the site has none', () => {
    expect(stampTexts(['site_name', 'site_name_ar'], { ...facts, site_name_ar: 'موقع طرابلس' })).toEqual(['Site A', 'موقع طرابلس']);
    expect(stampTexts(['site_name_ar'], { ...facts, site_name_ar: null })).toEqual([]);
  });
  it('draws Arabic letters (joined, with the bundled font) on the copy', async () => {
    const src = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#556' } }).jpeg().toBuffer();
    const out = await burnStamp(src, 'image/jpeg', ['Site A', 'موقع طرابلس الغربية'], 'bottom_right');
    expect(out).not.toBeNull();
    const plain = await sharp(src).jpeg({ quality: 90 }).toBuffer();
    expect(out!.buffer.equals(plain)).toBe(false);
    if (process.env.STAMP_PREVIEW) await sharp(out!.buffer).toFile(process.env.STAMP_PREVIEW);
  });
});
