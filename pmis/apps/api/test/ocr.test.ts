import { readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { ocrBytes, ocrConfigFrom, ocrKindOf, OCR_DEFAULTS, type OcrExec } from '../src/documents/ocr';

/** ENG-14: the OCR wrapper with both programs stubbed. No process is started and no database is used. */
const left = async () => (await readdir(tmpdir())).filter((f) => f.startsWith('pmis-ocr-'));

describe('ocrKindOf', () => {
  it('reads scanned pdf and raster images, not svg, gif, webp or office files', () => {
    expect(ocrKindOf('a.PDF', 'application/octet-stream')).toBe('pdf');
    expect(ocrKindOf('a.bin', 'application/pdf')).toBe('pdf');
    expect(ocrKindOf('a.jpg', 'image/jpeg')).toBe('image');
    expect(ocrKindOf('a.tiff', 'application/octet-stream')).toBe('image');
    expect(ocrKindOf('a.svg', 'image/svg+xml')).toBeNull();
    expect(ocrKindOf('a.gif', 'image/gif')).toBeNull();
    expect(ocrKindOf('a.webp', 'image/webp')).toBeNull();
    expect(ocrKindOf('a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBeNull();
  });
});

describe('ocrConfigFrom', () => {
  it('keeps good values, clamps numbers, and refuses a language list that is not plain codes', () => {
    expect(ocrConfigFrom(null)).toEqual(OCR_DEFAULTS);
    expect(ocrConfigFrom({ langs: 'eng', maxPages: 5, dpi: 150 })).toMatchObject({ langs: 'eng', maxPages: 5, dpi: 150 });
    expect(ocrConfigFrom({ maxPages: 9999, dpi: 10, timeoutMs: 1 })).toMatchObject({ maxPages: 100, dpi: 100, timeoutMs: 5000 });
    expect(ocrConfigFrom({ langs: 'eng; rm -rf /' }).langs).toBe(OCR_DEFAULTS.langs);
    expect(ocrConfigFrom({ langs: '-l' }).langs).toBe(OCR_DEFAULTS.langs);
  });
});

describe('ocrBytes', () => {
  it('reads an image with one tesseract call and normalises the text', async () => {
    const calls: string[][] = [];
    const exec: OcrExec = async (cmd, args) => { calls.push([cmd, ...args]); return { stdout: '  Site   TRP-1 \n delivered ' }; };
    const r = await ocrBytes(Buffer.from('x'), 'scan.png', 'image/png', { langs: 'ara+eng' }, exec);
    expect(r).toEqual({ status: 'ocr', text: 'Site TRP-1 delivered', pages: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('tesseract');
    expect(calls[0]).toContain('ara+eng');
    expect(await left()).toEqual([]);
  });

  it('draws the pdf pages with the page cap, reads each in order and removes the temp directory', async () => {
    const calls: string[][] = [];
    const exec: OcrExec = async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === 'pdftoppm') { const prefix = args[args.length - 1]!; await writeFile(`${prefix}-2.png`, 'b'); await writeFile(`${prefix}-1.png`, 'a'); return { stdout: '' }; }
      return { stdout: args[0]!.endsWith('p-1.png') ? 'first' : 'second' };
    };
    const r = await ocrBytes(Buffer.from('%PDF'), 'scan.pdf', 'application/pdf', { maxPages: 2 }, exec);
    expect(r).toEqual({ status: 'ocr', text: 'first second', pages: 2 });
    expect(calls[0]!.slice(0, 6)).toEqual(['pdftoppm', '-r', '200', '-f', '1', '-l']);
    expect(calls[0]![6]).toBe('2');
    expect(await left()).toEqual([]);
  });

  it('answers empty for blank text, unsupported for other files, too_large over the cap, and failed when a program fails', async () => {
    const blank: OcrExec = async () => ({ stdout: ' \n ' });
    expect((await ocrBytes(Buffer.from('x'), 'a.jpg', 'image/jpeg', {}, blank)).status).toBe('empty');
    expect((await ocrBytes(Buffer.from('x'), 'a.xlsx', 'application/vnd.ms-excel', {}, blank)).status).toBe('unsupported');
    expect((await ocrBytes(Buffer.alloc(2048), 'a.jpg', 'image/jpeg', { maxBytes: 1024 }, blank)).status).toBe('too_large');
    const boom: OcrExec = async () => { throw new Error('timeout'); };
    expect(await ocrBytes(Buffer.from('x'), 'a.jpg', 'image/jpeg', {}, boom)).toEqual({ status: 'failed', text: '', pages: 0 });
    expect(await left()).toEqual([]);
  });
});
