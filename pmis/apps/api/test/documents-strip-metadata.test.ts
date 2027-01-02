import { describe, expect, it } from 'vitest';
import { stripImageMetadata } from '../src/documents/strip-metadata';
import { readMediaGeo } from '../src/documents/geo';

const CFG = { panorama: true, panorama_min_ratio: 2, panorama_min_width_px: 1000, drone_makes: [] };

/** A minimal JPEG: SOI, APP1 Exif with a GPS IFD pointing at 32.9/13.2, SOF0, SOS + scan bytes, EOI. */
function jpegWithGps(): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 4 * 12 + 4 + 48);
  tiff.write('II', 0, 'latin1'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  let p = 8;
  tiff.writeUInt16LE(1, p); p += 2;                       // IFD0: one entry (GPS pointer)
  tiff.writeUInt16LE(0x8825, p); tiff.writeUInt16LE(4, p + 2); tiff.writeUInt32LE(1, p + 4); tiff.writeUInt32LE(26, p + 8); p += 12;
  tiff.writeUInt32LE(0, p); p += 4;                       // next IFD
  const gpsAt = p;                                        // 26
  tiff.writeUInt16LE(4, p); p += 2;
  const entry = (tag: number, type: number, count: number, value: number) => {
    tiff.writeUInt16LE(tag, p); tiff.writeUInt16LE(type, p + 2); tiff.writeUInt32LE(count, p + 4); tiff.writeUInt32LE(value, p + 8); p += 12;
  };
  const dataAt = gpsAt + 2 + 4 * 12 + 4;                  // rationals live here
  entry(1, 2, 2, 0x0000004e);                             // LatRef "N"
  entry(2, 5, 3, dataAt);                                 // latitude DMS
  entry(3, 2, 2, 0x00000045);                             // LonRef "E"
  entry(4, 5, 3, dataAt + 24);                            // longitude DMS
  tiff.writeUInt32LE(0, p); p += 4;
  const rat = (o: number, n: number, d: number) => { tiff.writeUInt32LE(n, o); tiff.writeUInt32LE(d, o + 4); };
  rat(dataAt, 32, 1); rat(dataAt + 8, 54, 1); rat(dataAt + 16, 0, 1);        // 32.9
  rat(dataAt + 24, 13, 1); rat(dataAt + 32, 12, 1); rat(dataAt + 40, 0, 1);  // 13.2
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.alloc(2), Buffer.from('Exif\0\0', 'latin1'), tiff]);
  app1.writeUInt16BE(app1.length - 2, 2);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x20, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22, 0x33, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof, sos]);
}

describe('stripImageMetadata (item 254)', () => {
  it('removes EXIF/GPS from a JPEG download copy and keeps the image segments', () => {
    const original = jpegWithGps();
    expect(readMediaGeo(original, 'image/jpeg', CFG).lat).toBeCloseTo(32.9, 5);
    const stripped = stripImageMetadata(original, 'image/jpeg');
    expect(stripped.length).toBeLessThan(original.length);
    expect(readMediaGeo(stripped, 'image/jpeg', CFG).lat).toBeNull();
    expect(stripped.includes(Buffer.from('Exif\0\0', 'latin1'))).toBe(false);
    expect(stripped[0]).toBe(0xff); expect(stripped[1]).toBe(0xd8);
    expect(stripped.subarray(stripped.length - 2)).toEqual(Buffer.from([0xff, 0xd9]));
    // the stored original is untouched
    expect(readMediaGeo(original, 'image/jpeg', CFG).lat).toBeCloseTo(32.9, 5);
  });

  it('removes eXIf and text chunks from a PNG and leaves other bytes alone', () => {
    const chunk = (type: string, data: Buffer) => {
      const c = Buffer.alloc(12 + data.length);
      c.writeUInt32BE(data.length, 0); c.write(type, 4, 'latin1'); data.copy(c, 8);
      return c;
    };
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', Buffer.alloc(13)),
      chunk('eXIf', Buffer.from('II*\0gps', 'latin1')),
      chunk('tEXt', Buffer.from('GPS\0 32.9,13.2', 'latin1')),
      chunk('IDAT', Buffer.from([1, 2, 3])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    const stripped = stripImageMetadata(png, 'image/png');
    expect(stripped.includes(Buffer.from('eXIf'))).toBe(false);
    expect(stripped.includes(Buffer.from('32.9'))).toBe(false);
    expect(stripped.includes(Buffer.from('IDAT'))).toBe(true);
    expect(stripped.includes(Buffer.from('IEND'))).toBe(true);
  });

  it('returns non-image bytes unchanged', () => {
    const pdf = Buffer.from('%PDF-1.7 not an image');
    expect(stripImageMetadata(pdf, 'application/pdf')).toEqual(pdf);
  });
});
