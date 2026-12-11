import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { SessionService } from '../auth/session.service';
import { StepUpService } from '../auth/step-up.service';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { SyslogService } from '../auth/syslog.service';
import { UserStateService } from '../auth/user-state.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { importMaxRows, type UploadedFile } from '../templates/upload.interceptor';
import { guardXlsx, normalizeSpreadsheetPrefixes } from '../templates/xlsx-guard';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(1000);
const field = z.enum(['email', 'phone']);
export const STAFF_PHONE_RE = /^\+218 9[0-9] [0-9]{3} [0-9]{4}$/;
const EMPLOYEE_ID = /^[0-9]{4}$/;

/** TPL-STAFF (9103): the issued header row, in order. */
export const STAFF_IMPORT_HEADERS = ['employee_id', 'name_en', 'name_ar', 'email', 'phone', 'position', 'team', 'main_role', 'region', 'status', 'notes'] as const;

/** One spreadsheet cell as text; formulas and error cells read as empty so the row is reported, never evaluated. */
function cellText(cell: ExcelJS.Cell): string | null {
  const v = cell.value;
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object' && 'richText' in v) return (v.richText as { text: string }[]).map((t) => t.text).join('');
  if (typeof v === 'object' && 'text' in v) return String((v as { text: unknown }).text ?? '');
  return null;
}

/** Excel may store 0123 as the number 123; the registry ID is the zero-padded four digits. */
function padEmployeeId(v: string | null | undefined): string {
  const t = (v ?? '').trim();
  return /^[0-9]{1,4}$/.test(t) ? t.padStart(4, '0') : t;
}

/** MatrixAssignee as the screen sends it back: only kind and ref_id count; the label and the person's data are read again by the database. */
const assignee = z
  .object({
    kind: z.enum(['user', 'role', 'group']),
    ref_id: z.guid(),
    label: z.string().max(300).optional(),
    employee_id: z.string().max(10).nullable().optional(),
    user_id: z.guid().optional(),
    account_status: z.enum(['active', 'deactivated', 'deleted']).optional(),
    member_count: z.number().int().min(0).optional(),
  })
  .strict();
const fieldVisibility = z.object({ default_visible: z.boolean(), allow: z.array(assignee).max(500), deny: z.array(assignee).max(500) }).strict();
const visibilityBody = z
  .object({
    fields: z
      .object({ email: fieldVisibility.optional(), phone: fieldVisibility.optional() })
      .strict()
      .refine((f) => f.email !== undefined || f.phone !== undefined, { message: 'Give the settings of email, phone or both.' }),
    reason,
  })
  .strict();

/** StaffMemberInput (9102): the create body. Status starts active and hidden_fields empty; both change afterwards through people_save_staff. */
const createBody = z
  .object({
    employee_id: z.string().regex(EMPLOYEE_ID, 'Four digits.'),
    name_en: z.string().trim().min(2).max(200),
    name_ar: z.string().trim().min(2).max(200),
    email: z.string().trim().max(254).email(),
    phone: z.string().regex(STAFF_PHONE_RE, 'The registry format is +218 9X XXX XXXX.'),
    position: z.string().trim().min(1).max(200),
    team: z.enum(['cw', 'te', 'both', 'none']).default('none'),
    main_role: z.string().trim().max(200).nullable().optional(),
    region: z.enum(['Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All']),
    notes: z.string().trim().max(2000).nullable().optional(),
    hidden_fields: z.array(field).max(2).optional(),
    reason,
  })
  .strict();

/** The list query (9102): q matches the ID, either name, the email or the phone; team, region and status filter exactly. */
const listQuery = z
  .object({
    q: z.string().trim().max(200).optional(),
    team: z.enum(['cw', 'te', 'both', 'none']).optional(),
    region: z.enum(['Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All']).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.coerce.number().int().min(0).default(0),
  })
  .strict();

/** StaffMemberPatch: StaffMemberFields + reason, at least one field. The employee ID and the status never change here. */
const patchBody = z
  .object({
    name_en: z.string().trim().min(2).max(200).optional(),
    name_ar: z.string().trim().min(2).max(200).optional(),
    email: z.string().trim().max(254).email().optional(),
    phone: z.string().regex(STAFF_PHONE_RE, 'The registry format is +218 9X XXX XXXX.').optional(),
    position: z.string().trim().min(1).max(200).optional(),
    team: z.enum(['cw', 'te', 'both', 'none']).optional(),
    main_role: z.string().trim().max(200).nullable().optional(),
    region: z.enum(['Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All']).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    hidden_fields: z.array(field).max(2).optional(),
    reason,
  })
  .strict();

/** Directory query (REP2-F2): search, team, region and status filters; limit and cursor are parsed by the shared helpers. */
const directoryQuery = z
  .object({
    q: z.string().trim().max(200).optional(),
    team: z.enum(['cw', 'te', 'both', 'none']).optional(),
    region: z.enum(['Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All']).optional(),
    status: z.enum(['active', 'inactive', 'all']).optional(),
  })
  .strict();

/**
 * Staff registry (B13; migration 0142, contract 0.15.56): the hover card for any signed-in employee, the field-visibility settings of email and phone, and the
 * edit of a row (including hiding a field for one employee). The database decides everything (people_* doors, owner sham_definer): who may administer (System
 * Admin or an all-regions holder of users.edit), the visibility of each field for the caller, the version, the uniqueness and the audit row. Nothing here logs
 * a phone or an email. REP2-F2 (migration 9154, contract 0.15.9154) adds the directory: the same card-shaped rows, visibility applied, for every signed-in
 * employee — the admin list (GET /staff-registry, #3410) stays the administrators' full rows.
 */
@Injectable()
export class StaffRegistryService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    private readonly sessions: SessionService,
    private readonly states: UserStateService,
    private readonly syslog: SyslogService,
  ) {}

  private async one(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(sql);
    return rows[0]?.r ?? {};
  }

  /** 403 before any step-up for a caller who cannot administer the registry. */
  private async requireAdmin(): Promise<void> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT people_staff_can_admin() AS ok`;
    if (rows[0]?.ok !== true) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin or an all-regions holder of users.edit administers the staff registry.' });
    }
  }

  private static notFound(): ProblemException {
    return new ProblemException(404, 'not_found', { detail: 'This employee ID is not in the staff registry.' });
  }

  /** GET /staff-registry/directory (REP2-F2): card-shaped rows, visibility applied, for every signed-in employee. */
  async directory(q: Record<string, unknown>): Promise<Json> {
    const { limit: _limit, cursor: _cursor, ...filters } = q; // limit and cursor are read below by the shared helpers; the strict filter schema must not see them
    void _limit; void _cursor;
    const b = parse(directoryQuery, filters);
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(typeof q.cursor === 'string' ? q.cursor : undefined, 1);
    const r = await this.one(
      Prisma.sql`SELECT people_staff_directory(${b.q ?? null}::text, ${b.team ?? null}::text, ${b.region ?? null}::text, ${b.status ?? null}::text, ${limit}::int, ${cursor?.[0] ?? null}::text) AS r`,
    );
    const page = (r.page ?? {}) as { next_cursor?: string | null };
    return { items: r.items ?? [], page: { limit, next_cursor: page.next_cursor ? encodeCursor([page.next_cursor]) : null } };
  }

  /** GET /staff-registry/{employee_id}. N-092 (0899): a served card is a 'staff' who-viewed row when that type is on. */
  async card(employeeId: string): Promise<Json> {
    if (!EMPLOYEE_ID.test(employeeId)) throw StaffRegistryService.notFound();
    const r = await this.one(Prisma.sql`SELECT people_staff_card(${employeeId}::text) AS r`);
    await this.db.tx.$executeRaw(Prisma.sql`SELECT log_record_view('staff'::text, ${employeeId}::text, NULL::uuid, NULL::int)`);
    return r;
  }

  /** GET /staff-registry (9102): the paged, filtered list. The 403 comes before any data, as with the visibility door. */
  async list(rawQuery: unknown): Promise<Json> {
    const q = parse(listQuery, rawQuery);
    await this.requireAdmin();
    return this.one(
      Prisma.sql`SELECT people_staff_list(${q.q ?? null}::text, ${q.team ?? null}::text, ${q.region ?? null}::text, ${q.status ?? null}::text, ${q.limit}::int, ${q.cursor}::int) AS r`,
    );
  }

  /** POST /staff-registry (9102): one new row. Duplicates are the function's 409; the step-up precedes the write. */
  async create(auth: AuthContext, raw: unknown): Promise<Json> {
    const { reason: why, ...row } = parse(createBody, raw);
    await this.requireAdmin();
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT people_create_staff(${JSON.stringify(row)}::jsonb, ${why}::text) AS r`);
  }

  /** GET /staff-registry/visibility */
  async visibility(): Promise<Json> {
    await this.requireAdmin();
    return this.one(Prisma.sql`SELECT people_staff_visibility_get() AS r`);
  }

  /** PUT /staff-registry/visibility */
  async setVisibility(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(visibilityBody, raw);
    await this.requireAdmin();
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const fields: Json = {};
    for (const f of ['email', 'phone'] as const) {
      const v = b.fields[f];
      if (!v) continue;
      const refs = (l: typeof v.allow) => l.map((a) => ({ kind: a.kind, ref_id: a.ref_id }));
      fields[f] = { default_visible: v.default_visible, allow: refs(v.allow), deny: refs(v.deny) };
    }
    return this.one(Prisma.sql`SELECT people_save_staff_visibility(${JSON.stringify(fields)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
  }

  /** PATCH /staff-registry/{employee_id} */
  async update(auth: AuthContext, employeeId: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    if (raw !== null && typeof raw === 'object' && 'employee_id' in raw) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'The employee ID cannot change: deactivate the row and add a new one.',
        errors: [{ path: '/employee_id', code: 'read_only', message: 'The employee ID cannot change here.' }],
      });
    }
    const b = parse(patchBody, raw);
    const { reason: why, ...changes } = b;
    if (Object.keys(changes).length === 0) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'Give at least one field to change.',
        errors: [{ path: '/', code: 'required', message: 'Give at least one field to change.' }],
      });
    }
    await this.requireAdmin();
    if (!EMPLOYEE_ID.test(employeeId)) throw StaffRegistryService.notFound();
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT people_save_staff(${employeeId}::text, ${JSON.stringify(changes)}::jsonb, ${why}::text, ${etag}::int) AS r`);
  }

  /** POST /staff-registry/{employee_id}/deactivate|reactivate (9103). Deactivation also disables the linked account
   * through the identity door and revokes its sessions, in the same transaction, so "cannot sign in" is true even
   * when the registry row was already inactive. Reactivation is registry-only: the account is re-enabled in Users. */
  async setStatus(auth: AuthContext, employeeId: string, status: 'active' | 'inactive', ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    await this.requireAdmin();
    if (!EMPLOYEE_ID.test(employeeId)) throw StaffRegistryService.notFound();
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const r = await this.one(
      Prisma.sql`SELECT people_set_staff_status(${employeeId}::text, ${status}::text, ${b.reason}::text, ${etag}::int) AS r`,
    );
    if (status === 'inactive') await this.disableLinked(auth, r, b.reason);
    return r.member as Json;
  }

  /** The sign-in cascade of a deactivation: identity door, deferred last-admin check, session revocation. */
  private async disableLinked(auth: AuthContext, envelope: Json, why: string): Promise<number> {
    const linked = envelope.linked_user as { id: string; status: string; deleted_at: string | null } | null;
    if (!linked || linked.deleted_at || (linked.status !== 'active' && linked.status !== 'pending_assignment')) return 0;
    await this.db.tx.$executeRaw`SELECT staff_registry_disable_user(${linked.id}::uuid, ${why}::text)`;
    await this.db.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    const ended = await this.sessions.revokeAll(linked.id, auth.user.id, 'staff_deactivated');
    await this.syslog.write('info', 'session_revoked_by_admin', { target_user: linked.id, sessions: ended, reason: 'staff_deactivated' }, auth.user.id);
    this.states.invalidate(linked.id);
    return ended;
  }

  /** POST /staff-registry/bulk-deactivate (9103): one step-up, per-row savepoints, done/skipped/failed listed.
   * Already-inactive rows with a live linked account still get the sign-in cascade; unknown, self, break-glass,
   * privileged and last-admin rows fail alone and never abort the batch. */
  async bulkDeactivate(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(z.object({ employee_ids: z.array(z.string().max(10)).min(1).max(200), reason }).strict(), raw);
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const ids = [...new Set(b.employee_ids.map((x) => x.trim()))];
    const done: Json[] = []; const skipped: Json[] = []; const failed: Json[] = [];
    for (const id of ids) {
      if (!EMPLOYEE_ID.test(id)) { failed.push({ employee_id: id, code: 'not_found', message: 'This employee ID is not in the staff registry.' }); continue; }
      await this.db.tx.$executeRaw`SAVEPOINT bulk_item`;
      try {
        const r = await this.one(Prisma.sql`SELECT people_set_staff_status(${id}::text, 'inactive'::text, ${b.reason}::text, ${null}::int) AS r`);
        const linked = r.linked_user as { id: string; status: string; deleted_at: string | null } | null;
        const live = !!linked && !linked.deleted_at && (linked.status === 'active' || linked.status === 'pending_assignment');
        if (r.changed !== true && !live) {
          await this.db.tx.$executeRaw`RELEASE SAVEPOINT bulk_item`;
          skipped.push({ employee_id: id, code: 'invalid_transition', message: 'Already inactive.' });
          continue;
        }
        const ended = await this.disableLinked(auth, r, b.reason);
        await this.db.tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT bulk_item`;
        const member = r.member as Json;
        done.push({ employee_id: id, version: member.version, already_inactive: r.changed !== true, sessions_revoked: ended });
      } catch (e) {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT bulk_item`;
        await this.db.tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT bulk_item`;
        const p = e instanceof ProblemException ? e : mapDbError(e);
        failed.push({ employee_id: id, code: p?.code ?? 'internal_error', message: p?.opts.detail ?? 'This row could not be deactivated.' });
      }
    }
    const bulkActionId = randomUUID();
    await this.db.tx.$executeRaw(Prisma.sql`SELECT people_staff_bulk_audit(${bulkActionId}::uuid,
      ${JSON.stringify({ done: done.map((d) => d.employee_id), skipped: skipped.length, failed: failed.length })}::jsonb, ${b.reason}::text)`);
    return { bulk_action_id: bulkActionId, summary: { requested: ids.length, done: done.length, skipped: skipped.length, failed: failed.length }, done, skipped, failed };
  }

  /** GET /staff-registry/import/template (9103): the issued TPL-STAFF workbook (hidden _tpl, locked headers,
   * drop-downs for team/region/status, instructions). Administrators only, like every registry door. */
  async importTemplate(): Promise<{ buffer: Buffer; fileName: string }> {
    await this.requireAdmin();
    const wb = new ExcelJS.Workbook();
    const data = wb.addWorksheet('Data');
    data.addRow([...STAFF_IMPORT_HEADERS]);
    data.getRow(1).font = { bold: true };
    data.getRow(1).eachCell((c) => { c.protection = { locked: true }; });
    data.columns.forEach((c) => { c.width = 18; });
    for (let row = 2; row <= 2001; row++) {
      for (let col = 1; col <= STAFF_IMPORT_HEADERS.length; col++) data.getCell(row, col).protection = { locked: false };
      data.getCell(row, 1).numFmt = '@';
      data.getCell(row, 7).dataValidation = { type: 'list', allowBlank: true, formulae: ['"cw,te,both,none"'] };
      data.getCell(row, 9).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Tripoli,Middle,WM,Zawia,Benghazi,GM,Sebha,All"'] };
      data.getCell(row, 10).dataValidation = { type: 'list', allowBlank: true, formulae: ['"active,inactive"'] };
    }
    await data.protect('', { selectLockedCells: true, selectUnlockedCells: true });
    const info = wb.addWorksheet('Instructions');
    info.addRows([
      ['TPL-STAFF version 1: one row per employee on the Data sheet.'],
      ['employee_id is exactly 4 digits and never changes. Phone format: +218 9X XXX XXXX.'],
      ['Rows absent from the file are left untouched. Nothing is deleted.'],
      ['Upload shows a preview first (new / changed / unchanged / error); applying imports the valid rows only.'],
      ['Changing the status of an existing row is refused in the import: use Deactivate / Reactivate.'],
    ]);
    info.columns[0]!.width = 110;
    const tpl = wb.addWorksheet('_tpl');
    tpl.addRows([['template_id', 'TPL-STAFF'], ['version', '1']]);
    tpl.state = 'veryHidden';
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, fileName: 'TPL-STAFF.xlsx' };
  }

  /** POST /staff-registry/import (9103): multipart TPL-STAFF upload. mode=preview returns the diff and writes
   * nothing; mode=apply (reason required) applies the valid rows. A missing/invalid _tpl, an unknown template
   * or a retired version is rejected and written to the System Log, as every template upload is. */
  async importStaff(auth: AuthContext, file: UploadedFile | undefined, rawBody: unknown, requestId: string | undefined): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const body = parse(z.object({ mode: z.enum(['preview', 'apply']).default('preview'), reason: reason.optional() }).strict(), rawBody ?? {});
    if (!file || file.size === 0) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Send the filled TPL-STAFF template as the form field "file".', errors: [{ path: '/file', code: 'required', message: 'A file is required.' }] });
    }
    const reject = async (reasonCode: string, detail: string): Promise<never> => {
      await this.syslog.write('warn', `template upload rejected: ${reasonCode}`,
        { reason: reasonCode, detail, template_id: 'TPL-STAFF', file_name: file.originalname.slice(0, 200), size: file.size }, auth.user.id, requestId, 'template-check');
      throw new ProblemException(422, 'template_rejected', { detail, extra: { reason: reasonCode }, commit: true });
    };
    const guard = guardXlsx(file.originalname, file.buffer);
    if (!guard.ok) return reject(guard.reason ?? 'not_xlsx', guard.detail ?? 'The file is not accepted.');
    let wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);
    } catch {
      const repacked = normalizeSpreadsheetPrefixes(file.buffer);
      const plain = repacked && guardXlsx(file.originalname, repacked).ok ? repacked : null;
      if (!plain) return reject('not_xlsx', 'The file could not be read as an .xlsx workbook.');
      try { wb = new ExcelJS.Workbook(); await wb.xlsx.load(plain as unknown as ExcelJS.Buffer); }
      catch { return reject('not_xlsx', 'The file could not be read as an .xlsx workbook.'); }
    }
    const tplSheet = wb.worksheets.find((w) => w.name === '_tpl');
    if (!tplSheet) return reject('tpl_missing', 'This file is not an approved template: the hidden _tpl sheet is missing. Download TPL-STAFF from the staff registry.');
    const kv = new Map<string, string>();
    tplSheet.eachRow((row) => { const k = cellText(row.getCell(1)); if (k) kv.set(k, cellText(row.getCell(2)) ?? ''); });
    if (kv.get('template_id') !== 'TPL-STAFF') return reject('wrong_template', 'This file is not the TPL-STAFF template.');
    if (kv.get('version') !== '1') return reject('outdated_version', 'This file was made from a retired TPL-STAFF version. Download the template again.');
    const data = wb.worksheets.find((w) => w.name === 'Data') ?? wb.worksheets.find((w) => w.name !== '_tpl' && w.name !== 'Instructions');
    if (!data) return reject('tpl_invalid', 'The file has no Data sheet.');
    const headers = STAFF_IMPORT_HEADERS.map((_, i) => (cellText(data.getRow(1).getCell(i + 1)) ?? '').trim());
    if (headers.some((h, i) => h !== STAFF_IMPORT_HEADERS[i])) {
      return reject('tpl_invalid', `The header row must be exactly: ${STAFF_IMPORT_HEADERS.join(', ')}.`);
    }
    const rowCap = Math.max(1001, importMaxRows() + 1);
    if (data.rowCount > rowCap) return reject('size_or_rows_exceeded', `The file has more than ${importMaxRows()} data rows.`);
    const rows: Json[] = [];
    for (let n = 2; n <= data.rowCount; n++) {
      const row = data.getRow(n);
      const values = STAFF_IMPORT_HEADERS.map((_, i) => cellText(row.getCell(i + 1)));
      if (values.every((v) => v === null || v.trim() === '')) continue;
      if (rows.length >= importMaxRows()) return reject('size_or_rows_exceeded', `The file has more than ${importMaxRows()} data rows.`);
      const obj: Json = { row_no: n };
      STAFF_IMPORT_HEADERS.forEach((h, i) => { obj[h] = h === 'employee_id' ? padEmployeeId(values[i]) : (values[i]?.trim() ?? ''); });
      rows.push(obj);
    }
    if (rows.length === 0) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The file has no data rows.', errors: [{ path: '/file', code: 'required', message: 'The file has no data rows.' }] });
    }
    return this.one(Prisma.sql`SELECT people_import_staff(${JSON.stringify(rows)}::jsonb, ${body.reason ?? ''}::text, ${body.mode === 'apply'}::boolean) AS r`);
  }
}
