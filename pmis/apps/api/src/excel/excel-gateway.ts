import { createHash } from 'node:crypto';
import { ProblemException } from '../common/problem';
import { newObjectKey } from '../documents/storage.service';
import { excelSecuritySettings, type ExcelSecuritySettings } from '../imports/excel-security';
import { extractWorkbookInWorker, probeWorkbookInWorker } from '../imports/excel-worker';
import { sheetValues } from './excel-engine';
import {
  ExcelStreamWorkbookModel, ExcelWorkbookModel,
  type ExcelCellModel, type ExcelModelCellValue, type ExcelModelDataValidation,
  type ExcelRowModel, type ExcelWorksheetModel,
} from './excel-model';
import { excelSurface, type ExcelSurface } from './excel-surfaces';

/**
 * The Excel gateway (item 9, Ahmed 2026-12-16, Master 8740-8749): the one door every template,
 * import, export and report surface passes through to touch a workbook, backed by the one internal
 * engine (`excel-engine.ts`). No surface imports a spreadsheet library; the gateway's workbook,
 * worksheet, row and cell types are the engine's own model, so every surface already speaks to the
 * engine through this door and there is no parallel path: `test/excel-surfaces.test.ts` scans the
 * source tree and fails on any direct import of the previous library, in this file included.
 *
 * Relations enforced here, for every registered surface (see `excel-surfaces.ts`):
 * - settings: the guarded `imports.excel_security` setting bounds every read (file size) and decides
 *   whether acceptances and rejections are audited; a surface cannot widen its own limits.
 * - permissions: `authorizeExcelSurface` checks the registry module/action through the permissions
 *   engine (AccessService); the surface keeps its finer region/tab/scope checks on top.
 * - storage: `storeExcelSurfaceWorkbook` keeps a produced workbook in object storage under the
 *   registry prefix, encrypted and scanned by ProtectedStorage exactly like every other object.
 * - audit: `auditExcelSurface` writes through the one audit door (`log_audit_write`) with the
 *   surface id, outcome, byte size and SHA-256, never the workbook content.
 */
export type ExcelWorkbook = ExcelWorkbookModel;
export type ExcelWorksheet = ExcelWorksheetModel;
export type ExcelCell = ExcelCellModel;
export type ExcelRow = ExcelRowModel;
export type ExcelCellValue = ExcelModelCellValue;
export type ExcelDataValidation = ExcelModelDataValidation;
export type ExcelWorkbookWriter = ExcelStreamWorkbookModel;

export class ExcelGatewayError extends Error {
  constructor(public readonly code: 'unregistered_surface' | 'file_too_large' | 'wrong_direction', message: string) {
    super(message);
    this.name = 'ExcelGatewayError';
  }
}

function surface(id: string, direction: 'read' | 'write' | 'stream-write'): ExcelSurface {
  let found: ExcelSurface;
  try {
    found = excelSurface(id);
  } catch {
    throw new ExcelGatewayError('unregistered_surface', `Unregistered Excel surface "${id}": add it to src/excel/excel-surfaces.ts first.`);
  }
  const ok =
    direction === 'read'
      ? found.direction === 'read' || found.direction === 'read-write'
      : direction === 'stream-write'
        ? found.direction === 'stream-write' || found.direction === 'write' || found.direction === 'read-write'
        : found.direction === 'write' || found.direction === 'read-write' || found.direction === 'stream-write';
  if (!ok) {
    throw new ExcelGatewayError('wrong_direction', `Excel surface "${id}" is registered as ${found.direction} and cannot ${direction} a workbook.`);
  }
  return found;
}

/** A new empty workbook for a writing surface (templates, exports, reports, error reports). */
export function createExcelWorkbook(surfaceId: string): ExcelWorkbook {
  surface(surfaceId, 'write');
  return new ExcelWorkbookModel();
}

/**
 * Reads a workbook for a reading surface. The one and only parse runs in the isolated reader
 * process (item 6): guard, rewrite and extraction there, under the settings resource limits; the
 * model returned here is built from that extraction, so the API process never re-parses the bytes.
 * The settings file-size bound is enforced here first, before the reader is even spawned.
 */
export async function loadExcelWorkbook(
  surfaceId: string,
  buffer: Buffer,
  options: { uploaded?: boolean; settings?: ExcelSecuritySettings; fileName?: string } = {},
): Promise<ExcelWorkbook> {
  surface(surfaceId, 'read');
  const settings = options.settings ?? excelSecuritySettings();
  const uploaded = options.uploaded !== false;
  // The size bound guards uploads. A workbook the product itself just generated (the weekly pack
  // reopens its own base export) is not an upload and may legitimately be larger.
  if (uploaded && settings.enabled && buffer.length > settings.max_file_bytes) {
    throw new ExcelGatewayError(
      'file_too_large',
      `The file is larger than ${Math.round(settings.max_file_bytes / 1024 / 1024)} MB (Settings > Data > Imports > Excel security).`,
    );
  }
  if (uploaded && settings.enabled) {
    // An uploaded formula cell is reported for the importer's per-cell row error (never evaluated,
    // its cached value never used).
    // Inventory probe first (sheets/cells/formulas under the same limits),
    // then the single extraction; a probe over the sheet bound refuses here.
    const probe = await probeWorkbookInWorker(buffer, settings, { fileName: options.fileName });
    if (probe.sheets.length > settings.max_sheets) {
      throw new ExcelGatewayError('file_too_large',
        `The workbook has ${probe.sheets.length} sheets, over the limit of ${settings.max_sheets} (Settings > Data > Imports > Excel security).`);
    }
    const extracted = await extractWorkbookInWorker(buffer, settings, { fileName: options.fileName });
    // Row-array view of every sheet, checked against the probe inventory so a
    // truncated extraction never reaches an import/report surface silently.
    for (const sheet of extracted.read.sheets) {
      const rows = sheetValues(sheet);
      const inv = probe.sheets.find((s) => s.name === sheet.name);
      if (inv && rows.length < inv.row_count) {
        throw new ExcelGatewayError('file_too_large',
          `Sheet "${sheet.name}" extracted ${rows.length} rows of ${inv.row_count} probed; refusing a truncated workbook.`);
      }
    }
    return ExcelWorkbookModel.fromRead(extracted.read);
  }
  // Not bounded by the upload settings (the product's own generated workbook, or the Excel
  // security layer switched off by an admin): still parsed only in the isolated reader, with
  // resource floors sized for the product's own exports. A generated workbook must hold values
  // only, so a formula there refuses the file inside the reader.
  const own: ExcelSecuritySettings = {
    ...settings,
    max_file_bytes: Math.max(settings.max_file_bytes, buffer.length),
    max_uncompressed_bytes: Math.max(settings.max_uncompressed_bytes, buffer.length * 4),
    max_sheets: Math.max(settings.max_sheets, 512),
    max_rows_per_sheet: Math.max(settings.max_rows_per_sheet, 1048576),
    max_columns_per_sheet: Math.max(settings.max_columns_per_sheet, 16384),
    max_cells_total: Math.max(settings.max_cells_total, 20000000),
    worker_timeout_ms: Math.max(settings.worker_timeout_ms, 120000),
    worker_cpu_ms: Math.max(settings.worker_cpu_ms, 120000),
    worker_memory_mb: Math.max(settings.worker_memory_mb, 1024),
    worker_rss_mb: Math.max(settings.worker_rss_mb, 2048),
  };
  const extracted = await extractWorkbookInWorker(buffer, own, {
    fileName: options.fileName,
    reportFormulas: uploaded,
  });
  return ExcelWorkbookModel.fromRead(extracted.read);
}

/** Serialises a workbook a surface built. Exports are not bounded by the upload size setting. */
export async function writeExcelWorkbookBuffer(surfaceId: string, wb: ExcelWorkbook): Promise<Buffer> {
  surface(surfaceId, 'write');
  return wb.toBuffer();
}

/** The streaming writer for the large Master export: each committed row goes to the file, nothing is kept in memory. */
export function streamExcelWorkbookWriter(surfaceId: string, filename: string): ExcelWorkbookWriter {
  surface(surfaceId, 'stream-write');
  return new ExcelStreamWorkbookModel(filename);
}

/** The permissions-engine port the gateway needs; AccessService satisfies it as it stands. */
export interface ExcelAccessPort {
  hasGrant(auth: { user: { id: string } }, module: string, action: ExcelSurface['permission']['action']): Promise<boolean>;
  requireAdmin(module: string, action: ExcelSurface['permission']['action']): Promise<void>;
}

/**
 * The permission relation of a surface, checked through the permissions engine: edit surfaces are
 * admin/delegate surfaces (the same test the database doors apply), the rest are grant surfaces.
 * Refusal is the standard 403 `action_forbidden`, identical to every other door.
 */
export async function authorizeExcelSurface(
  access: ExcelAccessPort,
  auth: { user: { id: string } },
  surfaceId: string,
): Promise<ExcelSurface> {
  const found = excelSurface(surfaceId);
  const { module, action } = found.permission;
  if (action === 'edit' || action === 'administer') {
    await access.requireAdmin(module, action);
    return found;
  }
  if (!(await access.hasGrant(auth, module, action))) {
    throw new ProblemException(403, 'action_forbidden', { detail: `You need ${action} on ${module}.` });
  }
  return found;
}

/** The audit port: the platform door service, whose `log_audit_write` call is the one audit writer. */
export interface ExcelAuditPort {
  auditWrite(action: string, entity: string, meta: Record<string, unknown>): Promise<void>;
}

/**
 * One audit row for a surface outcome, through the one audit door, honouring the Excel security
 * settings switches. Only metadata is recorded (surface, outcome, size, SHA-256, detail the caller
 * supplies); workbook content never enters the audit log.
 */
export async function auditExcelSurface(
  db: ExcelAuditPort,
  surfaceId: string,
  outcome: 'accepted' | 'rejected' | 'produced',
  detail: Record<string, unknown> = {},
  buffer?: Buffer,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
): Promise<boolean> {
  const found = excelSurface(surfaceId);
  if (outcome === 'rejected' && !settings.audit_rejections) return false;
  if (outcome !== 'rejected' && !settings.audit_acceptances) return false;
  const meta: Record<string, unknown> = { surface: found.id, kind: found.kind, outcome, ...detail };
  if (buffer) {
    meta.size_bytes = buffer.length;
    meta.sha256 = createHash('sha256').update(buffer).digest('hex');
  }
  await db.auditWrite(`excel.${found.id.replace(/-/g, '_')}.${outcome}`, 'excel_workbook', meta);
  return true;
}

/** The storage port: ProtectedStorage as StorageService exposes it (`storage.store`). */
export interface ExcelStoragePort {
  putGenerated(key: string, body: Buffer): Promise<void>;
  put(key: string, body: Buffer): Promise<void>;
  putStream(key: string, body: NodeJS.ReadableStream, size: number): Promise<void>;
  get(key: string): Promise<NodeJS.ReadableStream>;
  remove(key: string): Promise<void>;
}

/**
 * Keeps a workbook in object storage under the surface's registry prefix. A workbook the product
 * generated itself goes through `putGenerated` (encrypted, not virus-scanned, like every generated
 * export); an uploaded workbook goes through `put` (scanned before anything is stored). A surface
 * registered with no storage prefix is refused here instead of inventing a place to keep files.
 */
export async function storeExcelSurfaceWorkbook(
  storage: ExcelStoragePort,
  surfaceId: string,
  buffer: Buffer,
  origin: 'generated' | 'uploaded',
): Promise<string> {
  const found = excelSurface(surfaceId);
  if (!found.storage.prefix) {
    throw new ExcelGatewayError('wrong_direction', `Excel surface "${surfaceId}" is registered as streamed to the caller and is never stored.`);
  }
  const key = newObjectKey(found.storage.prefix);
  if (origin === 'generated') await storage.putGenerated(key, buffer);
  else await storage.put(key, buffer);
  return key;
}

/** The streaming twin of storeExcelSurfaceWorkbook for the large generated exports (Master, weekly pack):
 * the workbook never enters memory, and the key still comes from the registry prefix alone. */
export async function storeExcelSurfaceWorkbookStream(
  storage: ExcelStoragePort,
  surfaceId: string,
  body: NodeJS.ReadableStream,
  size: number,
): Promise<string> {
  const found = excelSurface(surfaceId);
  if (!found.storage.prefix) {
    throw new ExcelGatewayError('wrong_direction', `Excel surface "${surfaceId}" is registered as streamed to the caller and is never stored.`);
  }
  const key = newObjectKey(found.storage.prefix);
  await storage.putStream(key, body, size);
  return key;
}

/** Reads a stored workbook back through object storage (decrypted by ProtectedStorage). */
export async function readStoredExcelSurfaceWorkbook(storage: ExcelStoragePort, surfaceId: string, key: string): Promise<Buffer> {
  excelSurface(surfaceId);
  const chunks: Buffer[] = [];
  for await (const chunk of await storage.get(key)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as unknown as Uint8Array));
  }
  return Buffer.concat(chunks);
}
