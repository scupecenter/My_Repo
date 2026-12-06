import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { runTemplateImport, type ImportProfile } from '../src/imports/import-runner';
import { DATA_SHEET, TPL_SHEET } from '../src/templates/templates.service';

/** U-08: the shared pre-flight of the template importers, with a mocked database and a workbook built in memory. */
const columns = [{ code: 'a', header: 'Alpha' }, { code: 'b', header: 'Beta' }];
async function book(opts: { id?: string; version?: string; headers?: string[]; rows?: string[][] } = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const tpl = wb.addWorksheet(TPL_SHEET);
  tpl.addRow(['template_id', opts.id ?? 'TPL-X']);
  tpl.addRow(['version', opts.version ?? '3']);
  const data = wb.addWorksheet(DATA_SHEET);
  data.addRow(opts.headers ?? ['Alpha', 'Beta']);
  for (const r of opts.rows ?? []) data.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const file = (buffer: Buffer) => ({ originalname: 'x.xlsx', mimetype: 'application/octet-stream', size: buffer.length, buffer });
const mk = () => {
  const write = vi.fn(async () => undefined);
  const deps = { db: { tx: { $queryRaw: vi.fn(async () => [{ current_version: 3, columns }]) } }, syslog: { write } } as never;
  const apply = vi.fn(async (rows: Record<string, string>[]) => ({ n: rows.length }));
  const profile: ImportProfile<Record<string, string>, { n: number }> = {
    source: 'x-import', label: 'x import',
    messages: {
      fileRequired: 'file', guardFallback: 'guard', tplMissing: 'tpl', wrongTemplate: (id) => `wrong ${id}`, unknownOrInactive: 'inactive',
      outdated: (v, c) => `old ${v} ${c}`, tooManyRows: (m) => `max ${m}`, noRows: 'empty',
    },
    dateCells: false,
    accepts: (id) => id === 'TPL-X',
    parseRow: (cells, line) => ({ line: String(line), a: cells[0] ?? '', b: cells[1] ?? '' }),
    validateRow: (r) => (r.a === 'bad' ? [{ path: `/line ${r.line}`, code: 'invalid', message: 'bad value' }] : []),
    diffRow: (r) => (r.b === '' ? 'unchanged' : 'create'),
    apply,
    successMessage: 'x imported',
    successContext: (o) => ({ n: o.n }),
  };
  return { deps, write, apply, profile };
};
const run = (m: ReturnType<typeof mk>, f: ReturnType<typeof file> | undefined) => runTemplateImport(m.deps, m.profile, { file: f, userId: 'u', requestId: 'r', ctx: undefined });

describe('runTemplateImport', () => {
  it('applies the rows, counts them and logs once', async () => {
    const m = mk();
    const res = await run(m, file(await book({ rows: [['p', 'q'], ['r', ''], ['', '']] })));
    expect(res.counts).toEqual({ rows: 2, create: 1, update: 0, unchanged: 1 });
    expect(m.apply).toHaveBeenCalledOnce();
    expect(m.write).toHaveBeenCalledWith('info', 'x imported', { n: 2 }, 'u', 'r', 'x-import');
  });
  it.each([
    ['wrong_template', { id: 'TPL-Y' }],
    ['outdated_version', { version: '2' }],
    ['checksum_mismatch', { headers: ['Alpha', 'Gamma'] }],
  ])('refuses with 422 template_rejected and reason %s, and logs a warning', async (reason, opts) => {
    const m = mk();
    await expect(run(m, file(await book({ ...opts, rows: [['p', 'q']] })))).rejects.toMatchObject({ status: 422 });
    expect(m.write).toHaveBeenCalledWith('warn', `x import rejected: ${reason}`, expect.objectContaining({ reason }), 'u', 'r', 'x-import');
    expect(m.apply).not.toHaveBeenCalled();
  });
  it('refuses a missing file, an empty sheet and a row the profile finds invalid, without applying', async () => {
    const m = mk();
    await expect(run(m, undefined)).rejects.toBeTruthy();
    await expect(run(m, file(await book()))).rejects.toBeTruthy();
    await expect(run(m, file(await book({ rows: [['bad', 'q']] })))).rejects.toBeTruthy();
    expect(m.apply).not.toHaveBeenCalled();
  });
});
