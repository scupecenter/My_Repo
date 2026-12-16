import { describe, expect, it } from 'vitest';
import { unzipSync, zipSync } from 'fflate';
import { FILE_SANITIZE_DEFAULTS, SanitizeError, fileSanitizeSettings, sanitizeFile } from '../src/documents/file-sanitize';
import sharp from 'sharp';

/**
 * File protection item 6, operational: real bytes in, sanitised bytes out, through the isolated worker.
 * A JPEG carrying EXIF/GPS, a PDF carrying JavaScript/OpenAction/an external link and Info metadata, and a
 * DOCX carrying document properties, an embedded object and an external relationship must all come back
 * disarmed; a corrupt image is refused; the settings defaults are the safest set.
 */

const PDF_ACTIVE = Buffer.from(
  '%PDF-1.7\n' +
  '1 0 obj<</Type/Catalog/Pages 2 0 R/OpenAction 3 0 R/Names<</JavaScript 4 0 R>>>>endobj\n' +
  '2 0 obj<</Type/Pages/Kids[5 0 R]/Count 1>>endobj\n' +
  '3 0 obj<</S/JavaScript/JS(app.alert(1))>>endobj\n' +
  '4 0 obj<</Names[(x) 3 0 R]>>endobj\n' +
  '5 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Annots[<</Type/Annot/Subtype/Link/A<</S/URI/URI(https://evil.example)>> >>]>>endobj\n' +
  '6 0 obj<</Title(Secret Title)/Author(Jane GPS)/Creator(Tool)>>endobj\n' +
  'trailer<</Root 1 0 R/Info 6 0 R>>\n%%EOF',
  'latin1',
);

function docxWithActiveParts(): Buffer {
  return Buffer.from(zipSync({
    '[Content_Types].xml': Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'),
    'word/document.xml': Buffer.from('<w:document xmlns:w="urn:x"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>'),
    'docProps/core.xml': Buffer.from('<cp:coreProperties><dc:creator>Jane</dc:creator></cp:coreProperties>'),
    'word/embeddings/oleObject1.bin': Buffer.from('MZevil'),
    'word/_rels/document.xml.rels': Buffer.from('<Relationships><Relationship Id="r1" Type="http://x/hyperlink" Target="https://evil.example" TargetMode="External"/><Relationship Id="r2" Type="http://x/image" Target="media/i.png"/></Relationships>'),
  }));
}

describe('file sanitising (item 6)', () => {
  it('strips EXIF/GPS from a JPEG and re-encodes it, in the isolated worker', async () => {
    const plain = await sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 200, g: 30, b: 30 } } }).jpeg().toBuffer();
    // splice a real APP1 EXIF segment (GPS + camera) right after SOI, as a phone photo carries it
    const tiff = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4);
    tiff.write('II', 0, 'latin1'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x8825, 10); tiff.writeUInt16LE(4, 12);
    tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18); tiff.writeUInt32LE(0, 22);
    tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(0x0002, 28); tiff.writeUInt16LE(5, 30);
    tiff.writeUInt32LE(3, 32); tiff.writeUInt32LE(30, 36); // GPS latitude rationals would follow; pointer alone proves the block
    const app1Body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from('TestCamGPS', 'latin1')]);
    const app1 = Buffer.alloc(4 + app1Body.length);
    app1[0] = 0xff; app1[1] = 0xe1; app1.writeUInt16BE(app1Body.length + 2, 2); app1Body.copy(app1, 4);
    const original = Buffer.concat([plain.subarray(0, 2), app1, plain.subarray(2)]);
    expect(original.indexOf('Exif')).toBeGreaterThanOrEqual(0);
    expect(original.includes('TestCamGPS')).toBe(true);
    const r = await sanitizeFile(original, 'jpg');
    expect(r.actions).toEqual(['exif_stripped', 'image_reencoded']);
    expect(r.bytes.indexOf('Exif')).toBe(-1);
    expect(r.bytes.includes('TestCamGPS')).toBe(false);
    expect(r.bytes[0]).toBe(0xff);
    expect(r.bytes[1]).toBe(0xd8);
  });

  it('disarms a PDF: JavaScript, OpenAction, external URI and Info metadata gone, length preserved', async () => {
    const r = await sanitizeFile(PDF_ACTIVE, 'pdf');
    expect(r.actions).toEqual(['pdf_cdr']);
    expect(r.bytes.length).toBe(PDF_ACTIVE.length);
    const text = r.bytes.toString('latin1');
    expect(text).not.toContain('/JavaScript');
    expect(text).not.toContain('/OpenAction');
    expect(text).not.toContain('/URI');
    expect(text).not.toContain('Jane GPS');
    expect(text).not.toContain('Secret Title');
    expect(text).toContain('%PDF-1.7');
    expect(text).toContain('/Type/Catalog');
  });

  it('disarms a DOCX: docProps, embeddings and external relationships removed, content kept', async () => {
    const r = await sanitizeFile(docxWithActiveParts(), 'docx');
    expect(r.actions).toEqual(['ooxml_cdr']);
    const entries = unzipSync(new Uint8Array(r.bytes));
    expect(Object.keys(entries).sort()).toEqual(['[Content_Types].xml', 'word/_rels/document.xml.rels', 'word/document.xml']);
    const rels = Buffer.from(entries['word/_rels/document.xml.rels']!).toString('utf8');
    expect(rels).not.toContain('evil.example');
    expect(rels).toContain('media/i.png');
    expect(Buffer.from(entries['word/document.xml']!).toString('utf8')).toContain('Hello');
  });

  it('refuses a corrupt image instead of storing it, unless an admin chose keep_original', async () => {
    const corrupt = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x11, 0x22]);
    await expect(sanitizeFile(corrupt, 'jpg')).rejects.toBeInstanceOf(SanitizeError);
    const kept = await sanitizeFile(corrupt, 'jpg', { on_sanitize_failure: 'keep_original' });
    expect(kept.actions).toEqual(['sanitize_failed_kept_original']);
    expect(kept.bytes).toEqual(corrupt);
  });

  it('settings default to the safest complete set and clamp out-of-range values', () => {
    expect(fileSanitizeSettings(null)).toEqual(FILE_SANITIZE_DEFAULTS);
    expect(FILE_SANITIZE_DEFAULTS.strip_image_metadata).toBe(true);
    expect(FILE_SANITIZE_DEFAULTS.pdf_cdr).toBe(true);
    expect(FILE_SANITIZE_DEFAULTS.worker_isolation).toBe(true);
    expect(FILE_SANITIZE_DEFAULTS.on_sanitize_failure).toBe('reject');
    const s = fileSanitizeSettings({ image_quality: 500, worker_memory_mb: 1, heic_policy: 'bogus' });
    expect(s.image_quality).toBe(100);
    expect(s.worker_memory_mb).toBe(64);
    expect(s.heic_policy).toBe('scrub_gps');
  });

  it('leaves non-sanitised types byte-identical', async () => {
    const text = Buffer.from('plain text\n');
    const r = await sanitizeFile(text, 'txt');
    expect(r.bytes).toEqual(text);
    expect(r.actions).toEqual(['unchanged']);
  });
});

describe('file sanitising hardening (item 6, extra worker)', () => {
  it('removes dangling and single-quoted external OOXML relationships', async () => {
    const docx = Buffer.from(zipSync({
      '[Content_Types].xml': Buffer.from('<Types><Override PartName="/word/document.xml" ContentType="x"/><Override PartName="/docProps/core.xml" ContentType="y"/></Types>'),
      '_rels/.rels': Buffer.from('<Relationships><Relationship Id="r1" Type="http://x/core-properties" Target="docProps/core.xml"/><Relationship Id="r2" Type="http://x/main" Target="word/document.xml"/></Relationships>'),
      'word/document.xml': Buffer.from('<w/>'),
      'docProps/core.xml': Buffer.from('<cp><creator>Jane</creator></cp>'),
      'word/embeddings/oleObject1.bin': Buffer.from('MZ'),
      'word/_rels/document.xml.rels': Buffer.from("<Relationships><Relationship Id='r3' Type='http://x/oleObject' Target='embeddings/oleObject1.bin'/><Relationship Id='r4' Type='http://x/hyperlink' Target='https://evil.example' TargetMode='External'/></Relationships>"),
    }));
    const r = await sanitizeFile(docx, 'docx');
    const entries = unzipSync(new Uint8Array(r.bytes));
    expect(Buffer.from(entries['_rels/.rels']!).toString()).not.toContain('docProps');
    expect(Buffer.from(entries['_rels/.rels']!).toString()).toContain('word/document.xml');
    expect(Buffer.from(entries['word/_rels/document.xml.rels']!).toString()).not.toContain('evil.example');
    expect(Buffer.from(entries['word/_rels/document.xml.rels']!).toString()).not.toContain('oleObject1');
  });

  it('refuses an encrypted PDF it cannot inspect', async () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R/Encrypt 2 0 R>>\n%%EOF', 'latin1');
    await expect(sanitizeFile(pdf, 'pdf')).rejects.toMatchObject({ code: 'pdf_encrypted' });
  });

  it('strips external SVG references and foreignObject, keeps fragments', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><metadata>Jane GPS</metadata><image xlink:href="https://evil.example/x.png"/><use href="#shape"/><foreignObject><div>hi</div></foreignObject></svg>');
    const r = await sanitizeFile(svg, 'svg');
    expect(r.bytes.toString()).not.toContain('evil.example');
    expect(r.bytes.toString()).not.toContain('foreignObject');
    expect(r.bytes.toString()).toContain('href="#shape"');
  });
});
