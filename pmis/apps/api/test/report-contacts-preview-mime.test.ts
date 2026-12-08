import { describe, expect, it } from 'vitest';
import { PREVIEW_MIME_ALLOWLIST, previewMime } from '../src/contractors/report-contacts.service';

/** Audit P-L25: the preview type is read from the file's bytes and must be on the allowlist. */
describe('previewMime', () => {
  it('knows a PDF and an xlsx (zip) by their first bytes', () => {
    expect(previewMime(Buffer.from('%PDF-1.7\n...'))).toBe('application/pdf');
    expect(previewMime(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]))).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
  it('refuses anything else, whatever the name would say', () => {
    expect(previewMime(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(previewMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(previewMime(Buffer.alloc(0))).toBeNull();
  });
  it('the allowlist is exactly the two types', () => {
    expect([...PREVIEW_MIME_ALLOWLIST]).toEqual(['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
  });
});
