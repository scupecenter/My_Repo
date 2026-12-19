import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ProblemException } from '../src/common/problem';
import { CompanyRecordsService } from '../src/contractors/company-records.service';

/* 1702: a company document served by its own id (GET /files/{id}/download). No database: db, access and storage are stubs. */

const ID = '11111111-1111-4111-8111-111111111111';
const auth = {} as never;
function make(opts: { allowed?: boolean; row?: unknown }) {
  const sqls: string[] = [];
  const db = { tx: { $executeRaw: async () => 1, $queryRaw: async (q: { strings?: string[]; sql?: string }) => { sqls.push(String(q.sql ?? q.strings?.join('?'))); return [{ r: opts.row ?? null }]; } } };
  const access = { requireAnyModuleView: async () => { if (opts.allowed === false) throw new ProblemException(403, 'module_forbidden', { detail: 'no' }); } };
  const storage = { store: { get: async () => Readable.from([Buffer.from('x')]) } };
  const svc = new (CompanyRecordsService as unknown as new (...a: unknown[]) => CompanyRecordsService)(db, access, storage);
  return { svc, sqls };
}

describe('CompanyRecordsService.downloadById', () => {
  it('serves the file of a company document with the same headers as the party route', async () => {
    const { svc, sqls } = make({ row: { storage_key: 'k', original_name: 'licence.pdf', mime_type: 'application/pdf', size_bytes: 1 } });
    const r = await svc.downloadById(auth, ID);
    expect(r?.headers).toEqual({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    expect(sqls.join(' ')).toContain('company_document_file_by_id');
  });
  it('returns null when the id is not a company document (the caller goes on to the next kind)', async () => {
    expect(await make({ row: null }).svc.downloadById(auth, ID)).toBeNull();
  });
  it('returns null, without touching the database, for a caller without the contractors or procurement module', async () => {
    const { svc, sqls } = make({ allowed: false, row: { storage_key: 'k', original_name: 'a', mime_type: 'a/b', size_bytes: 1 } });
    expect(await svc.downloadById(auth, ID)).toBeNull();
    expect(sqls).toEqual([]);
  });
});
