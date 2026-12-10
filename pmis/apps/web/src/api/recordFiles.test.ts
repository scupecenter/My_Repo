import { describe, expect, it } from 'vitest';
import { recordFilePath } from './recordFiles';

describe('recordFilePath', () => {
  it('serves slot files and snag photos from the one file route, company documents from their own', () => {
    expect(recordFilePath({ source: 'document_file', id: 'a' }, 'o1')).toBe('/files/a/download');
    expect(recordFilePath({ source: 'snag_photo', id: 'b' }, 'o1')).toBe('/files/b/download');
    expect(recordFilePath({ source: 'company_document', id: 'c' }, 'p9')).toBe('/companies/p9/documents/c/file');
  });
});
