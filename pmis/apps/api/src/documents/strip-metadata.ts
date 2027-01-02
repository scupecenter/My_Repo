/**
 * Item 254: a downloaded or exported copy of an image carries no EXIF/GPS. The stored original
 * stays encrypted and untouched (it is the evidence, and geo.ts already read its point into the
 * database at upload); only the bytes that leave the system are stripped, segment by segment,
 * with no re-encode: JPEG APP1 (Exif and XMP, where GPS lives) and APP13 (Photoshop IRB) and
 * COM segments go, PNG eXIf/tEXt/iTXt/zTXt chunks go, WebP EXIF/XMP chunks go. Anything that
 * is not a recognised image, or a damaged one, is returned unchanged rather than corrupted.
 */
export function stripImageMetadata(data: Buffer, mime: string): Buffer {
  try {
    if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) return stripJpeg(data);
    if (data.length > 8 && data.toString('latin1', 1, 4) === 'PNG') return stripPng(data);
    if (data.length > 12 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return stripWebp(data);
  } catch {
    /* a damaged image leaves as it is; the download gate already decided it may leave */
  }
  void mime;
  return data;
}

function stripJpeg(data: Buffer): Buffer {
  const out: Buffer[] = [data.subarray(0, 2)];
  let p = 2;
  while (p + 4 <= data.length && data[p] === 0xff) {
    const marker = data[p + 1] as number;
    if (marker === 0xda || marker === 0xd9) break; // SOS / EOI: the rest is image data, copied whole
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { out.push(data.subarray(p, p + 2)); p += 2; continue; }
    const len = data.readUInt16BE(p + 2);
    if (len < 2 || p + 2 + len > data.length) return data; // damaged: unchanged
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe; // APP1 Exif/XMP, APP13 IRB, COM
    if (!drop) out.push(data.subarray(p, p + 2 + len));
    p += 2 + len;
  }
  out.push(data.subarray(p));
  return Buffer.concat(out);
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);

function stripPng(data: Buffer): Buffer {
  const out: Buffer[] = [data.subarray(0, 8)];
  let p = 8;
  while (p + 12 <= data.length) {
    const len = data.readUInt32BE(p);
    const type = data.toString('latin1', p + 4, p + 8);
    if (p + 12 + len > data.length) return data;
    if (!PNG_DROP.has(type)) out.push(data.subarray(p, p + 12 + len));
    p += 12 + len;
    if (type === 'IEND') break;
  }
  if (p < data.length) out.push(data.subarray(p));
  return Buffer.concat(out);
}

function stripWebp(data: Buffer): Buffer {
  const out: Buffer[] = [];
  let p = 12;
  while (p + 8 <= data.length) {
    const type = data.toString('latin1', p, p + 4);
    const len = data.readUInt32LE(p + 4);
    const total = 8 + len + (len % 2);
    if (p + total > data.length) return data;
    if (type !== 'EXIF' && type !== 'XMP ') out.push(data.subarray(p, p + total));
    p += total;
  }
  const body = Buffer.concat(out);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

/** True when the mime is an image whose metadata stripImageMetadata can remove. */
export function isStrippableImage(mime: string | null | undefined): boolean {
  return /^image\/(jpeg|png|webp)$/i.test(mime ?? '');
}
