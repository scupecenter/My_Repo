import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ExcelReadCell, ExcelReadSheet, ExcelReadWorkbook } from '../excel/excel-engine';
import { excelSecuritySettings, type ExcelSecuritySettings } from './excel-security';

/**
 * Isolated workbook reading (item 6, Ahmed 2026-12-16; audit gap closed 2026-12-16): the ONLY parse
 * of an uploaded workbook runs in a SEPARATE PROCESS (never a thread of the API), spawned with a
 * stripped environment, its own process group and hard limits from Settings > Data > Imports >
 * Excel security:
 *   - memory: V8 heap cap (--max-old-space-size = worker_memory_mb) plus a resident-memory ceiling
 *     (worker_rss_mb) watched from /proc; crossing either kills the whole process group;
 *   - CPU: worker_cpu_ms of processor time, watched from /proc/<pid>/stat and re-checked from the
 *     child's own resource usage on exit (the fallback where /proc does not exist);
 *   - wall time: worker_timeout_ms, after which the process group is SIGKILLed;
 *   - concurrency: at most worker_max_concurrent readers, a bounded queue
 *     (worker_queue_max) and a queue wait limit (worker_queue_timeout_ms), so uploads can neither
 *     starve the API of processes nor pile up unboundedly.
 * The package guard, the prefixed-SpreadsheetML rewrite and the full cell extraction all happen in
 * that process. The API process receives only the extracted values as bounded JSON, validates them
 * against the same settings limits, and builds its workbook model from the extraction: it never
 * re-parses the uploaded bytes, so a crafted file that makes the parser expand, loop or allocate
 * dies in the reader alone. The child enforces the sheet/row/column/cell-count/cell-length limits
 * while it extracts, and the reply size itself is capped from the settings.
 */
export interface WorkbookProbe {
  sheets: { name: string; row_count: number; column_count: number }[];
  cells_total: number;
  formula_cells: number;
  cpu_ms: number;
  peak_rss_mb: number;
  duration_ms: number;
}

/** What one extraction asks the reader for; defaults read every sheet in strict mode. */
export interface WorkbookExtractOptions {
  fileName?: string;
  /** Extract only these sheets (every sheet is still listed in sheetNames). */
  sheets?: string[];
  maxRow?: number;
  maxCol?: number;
  /** Legacy Master comparison: formula cells reported with their cached value, inert parts tolerated. */
  legacyMasterCompare?: boolean;
  /** Report formula cells with their cached value (default) instead of refusing the workbook;
   *  a workbook the product itself generated must hold values only, so it passes false. */
  reportFormulas?: boolean;
}

/** The probe inventory plus the extracted workbook the API process builds its model from. */
export interface ExtractedWorkbook extends WorkbookProbe {
  read: ExcelReadWorkbook;
}

export class ExcelWorkerError extends Error {
  constructor(
    public readonly code: 'timeout' | 'cpu' | 'memory' | 'queue' | 'parse' | 'limits' | 'unavailable',
    message: string,
    /** The engine/guard reason inside the reader (macros_not_allowed, not_xlsx, ...), when it named one. */
    public readonly reason?: string,
    /** The uploader-worded explanation and the logged form, computed in the reader on a parse refusal. */
    public readonly detail?: string,
    public readonly logged?: string,
  ) {
    super(message);
    this.name = 'ExcelWorkerError';
  }
}

/* Bounded admission: running readers + a FIFO queue with a wait limit. A timed-out waiter removes
 * itself, so a slot is never lost to a caller that already gave up. */
let running = 0;
interface Waiter { grant: () => void; }
const waiters: Waiter[] = [];

async function acquire(settings: ExcelSecuritySettings): Promise<void> {
  const maxConcurrent = Math.max(1, settings.worker_max_concurrent);
  if (running < maxConcurrent) { running += 1; return; }
  if (waiters.length >= Math.max(0, settings.worker_queue_max)) {
    throw new ExcelWorkerError('queue', 'Too many workbooks are being checked at once: try again in a moment.');
  }
  await new Promise<void>((resolve, reject) => {
    const waiter: Waiter = {
      grant: () => { clearTimeout(timer); resolve(); },
    };
    const timer = setTimeout(() => {
      const i = waiters.indexOf(waiter);
      if (i >= 0) waiters.splice(i, 1);
      reject(new ExcelWorkerError('queue', 'Too many workbooks are being checked at once: try again in a moment.'));
    }, Math.max(0, settings.worker_queue_timeout_ms));
    waiters.push(waiter);
  });
  running += 1;
}

function release(): void {
  running = Math.max(0, running - 1);
  const next = waiters.shift();
  if (next) next.grant();
}

/**
 * Where the one engine lives on disk, for the isolated reader which parses in a separate process and
 * therefore needs a path, not an import. In the built product this is the compiled
 * `excel-engine.js`; from source (tests, dev) it is the `.ts` file and the reader registers the
 * TypeScript loader the dev toolchain already carries.
 */
function excelEnginePath(): { enginePath: string; tsLoaderPath: string | null } {
  const here = join(dirname(__filename), '..', 'excel');
  const compiled = join(here, 'excel-engine.js');
  if (existsSync(compiled)) return { enginePath: compiled, tsLoaderPath: null };
  let tsLoaderPath: string | null;
  try {
    tsLoaderPath = createRequire(`${process.cwd()}/package.json`).resolve('tsx/cjs');
  } catch {
    tsLoaderPath = null;
  }
  return { enginePath: join(here, 'excel-engine.ts'), tsLoaderPath };
}

/**
 * The reader program: plain JS run by a fresh Node process, so it behaves the same from source and
 * from dist. It reads the workbook bytes from stdin, guards and parses them with the one engine,
 * counts and extracts against the limits it is handed, and prints exactly one JSON reply. It has no
 * environment (no database or signing secrets), no network need and no writable home; its only
 * input is the file and its only output the inventory plus, when asked, the extracted values.
 */
const READER_SOURCE = `
const limits = JSON.parse(process.argv[1]);
const chunks = [];
let inputBytes = 0;
process.stdin.on('data', (c) => {
  inputBytes += c.length;
  if (inputBytes > limits.maxInputBytes) { process.stdout.write(JSON.stringify({ ok: false, code: 'limits', reason: 'size_or_rows_exceeded', message: 'The workbook is larger than the Excel security settings allow.' })); process.exit(0); }
  chunks.push(c);
});
process.stdin.on('end', async () => {
  const done = (obj) => {
    const usage = process.resourceUsage();
    obj.cpu_ms = Math.round((usage.userCPUTime + usage.systemCPUTime) / 1000);
    obj.peak_rss_mb = Math.round(process.platform === 'darwin' ? usage.maxRSS / 1048576 : usage.maxRSS / 1024);
    const text = JSON.stringify(obj);
    if (text.length > limits.maxOutputBytes) {
      process.stdout.write(JSON.stringify({ ok: false, code: 'limits', reason: 'size_or_rows_exceeded', message: 'The workbook holds more extracted data than the Excel security settings allow.', cpu_ms: obj.cpu_ms, peak_rss_mb: obj.peak_rss_mb }));
      return;
    }
    process.stdout.write(text);
  };
  const buf = Buffer.concat(chunks);
  let engine = null;
  try {
    if (process.argv[3]) require(process.argv[3]);
    engine = require(process.argv[2]);
    const read = engine.readExcelWorkbook(buf, {
      fileName: limits.fileName,
      sheets: limits.sheets,
      maxRow: limits.maxRow,
      maxCol: limits.maxCol,
      legacyMasterCompare: limits.legacy === true,
      reportFormulas: limits.reportFormulas !== false,
      maxCells: limits.maxCellsTotal,
      guardLimits: {
        max_file_bytes: limits.maxFileBytes,
        max_uncompressed_bytes: limits.maxUncompressedBytes,
        max_entries: limits.maxEntries,
        max_sheets: limits.maxSheets,
        max_rows_per_sheet: limits.maxRows,
        max_columns_per_sheet: limits.maxColumns,
        max_cells_total: limits.maxCellsTotal,
        max_cell_chars: limits.maxCellChars,
      },
    });
    if (read.sheetNames.length > limits.maxSheets) {
      return done({ ok: false, code: 'limits', reason: 'size_or_rows_exceeded', message: 'The workbook has more than ' + limits.maxSheets + ' sheets (Settings > Data > Imports > Excel security).' });
    }
    let cellsTotal = 0;
    let formulaCells = 0;
    const sheets = [];
    for (const w of read.sheets) {
      let rowCount = 0;
      let columnCount = 0;
      let over = null;
      for (const [rowNo, cells] of w.rows) {
        rowCount = Math.max(rowCount, rowNo);
        for (const [letter, cell] of cells) {
          columnCount = Math.max(columnCount, engine.colIndex(letter));
          if (over) continue;
          cellsTotal += 1;
          if (cellsTotal > limits.maxCellsTotal) { over = 'The workbook has more than ' + limits.maxCellsTotal + ' filled cells (Settings > Data > Imports > Excel security).'; continue; }
          if (cell.formula) formulaCells += 1;
          const text = cell.value == null ? '' : cell.value instanceof Date ? cell.value.toISOString() : String(cell.value);
          if (text.length > limits.maxCellChars) over = 'A cell in sheet "' + String(w.name).slice(0, 60) + '" is longer than ' + limits.maxCellChars + ' characters (Settings > Data > Imports > Excel security).';
          if (!over && cell.formulaText && cell.formulaText.length > 32767) over = 'A formula in sheet "' + String(w.name).slice(0, 60) + '" is longer than a spreadsheet cell allows.';
        }
      }
      if (rowCount > limits.maxRows || columnCount > limits.maxColumns) {
        return done({ ok: false, code: 'limits', reason: 'size_or_rows_exceeded', message: 'Sheet "' + String(w.name).slice(0, 60) + '" is beyond the row/column limits in Settings > Data > Imports > Excel security.' });
      }
      if (over) return done({ ok: false, code: 'limits', reason: 'size_or_rows_exceeded', message: over });
      sheets.push({ name: w.name, row_count: rowCount, column_count: columnCount });
    }
    const reply = { ok: true, sheets, cells_total: cellsTotal, formula_cells: formulaCells };
    if (limits.extract) {
      const encCell = (cell) => {
        const out = Object.assign({}, cell);
        if (cell.value instanceof Date) out.value = { __excelDate: cell.value.toISOString() };
        return out;
      };
      reply.model = {
        sheetNames: read.sheetNames,
        properties: read.properties,
        identity: read.identity,
        structureProtected: read.structureProtected === true,
        sheets: read.sheets.map((w) => Object.assign({}, w, {
          rows: Array.from(w.rows, ([rowNo, cells]) => [rowNo, Array.from(cells, ([letter, cell]) => [letter, encCell(cell)])]),
          rowHeights: w.rowHeights ? Array.from(w.rowHeights) : undefined,
          columns: w.columns ? w.columns.map((c) => c || null) : undefined,
        })),
      };
    }
    done(reply);
  } catch (e) {
    const message = String((e && e.message) || e).slice(0, 300);
    const memory = /heap out of memory|allocation failed|out of memory/i.test(message);
    const reason = e && typeof e.code === 'string' ? e.code : undefined;
    const reply = { ok: false, code: memory ? 'memory' : reason === 'size_or_rows_exceeded' ? 'limits' : 'parse', reason, message };
    if (!memory && engine && engine.explainUnreadableWorkbook) {
      try {
        const why = engine.explainUnreadableWorkbook(buf, e);
        reply.detail = why.detail;
        reply.logged = why.logged;
      } catch { /* the plain message above still refuses the file */ }
    }
    done(reply);
  }
});
`;

/** Processor time of the child in ms from /proc (Linux); null where /proc is unavailable. */
function childCpuMs(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    // After comm: state is field 3 overall, so utime (14) and stime (15) sit at indexes 11 and 12.
    const ticks = Number(fields[11]) + Number(fields[12]);
    return Number.isFinite(ticks) ? (ticks * 1000) / 100 : null; // USER_HZ is 100 on Linux
  } catch {
    return null;
  }
}

/** Resident memory of the child in MB from /proc (Linux); null where /proc is unavailable. */
function childRssMb(pid: number): number | null {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(status);
    return m ? Number(m[1]) / 1024 : null;
  } catch {
    return null;
  }
}

interface ReaderReply {
  ok: boolean;
  code?: string;
  reason?: string;
  message?: string;
  detail?: string;
  logged?: string;
  sheets?: WorkbookProbe['sheets'];
  cells_total?: number;
  formula_cells?: number;
  cpu_ms?: number;
  peak_rss_mb?: number;
  model?: unknown;
}

/** The reply cap: an inventory is small; an extraction is bounded by the uncompressed budget. */
function maxOutputBytes(settings: ExcelSecuritySettings, extract: boolean): number {
  if (!extract) return 1024 * 1024;
  return Math.min(128 * 1024 * 1024, Math.max(4 * 1024 * 1024, settings.max_uncompressed_bytes * 2));
}

const badReply = (message: string): ExcelWorkerError => new ExcelWorkerError('parse', message);
const overReply = (message: string): ExcelWorkerError =>
  new ExcelWorkerError('limits', message, 'size_or_rows_exceeded');

function cleanRecord(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof v === 'string' && k.length <= 255 && v.length <= 32767) out[k] = v;
  }
  return out;
}

/**
 * Validates the reader's extraction against the settings limits and rebuilds the read workbook.
 * The API process trusts nothing from the reply beyond these bounds: sheet/cell counts, row and
 * column positions, value types and string lengths are all re-checked here, without re-parsing.
 */
function decodeModel(raw: unknown, settings: ExcelSecuritySettings, opts: WorkbookExtractOptions): ExcelReadWorkbook {
  if (!raw || typeof raw !== 'object') throw badReply('The isolated Excel reader returned no workbook.');
  const m = raw as Record<string, unknown>;
  const sheetNames = m.sheetNames;
  if (!Array.isArray(sheetNames) || sheetNames.some((n) => typeof n !== 'string' || n.length > 255)) {
    throw badReply('The isolated Excel reader returned an invalid sheet list.');
  }
  if (sheetNames.length > settings.max_sheets) {
    throw overReply(`The workbook has more than ${settings.max_sheets} sheets (Settings > Data > Imports > Excel security).`);
  }
  if (new Set(sheetNames.map((n) => (n as string).toLowerCase())).size !== sheetNames.length) {
    throw badReply('The workbook holds two sheets with the same name.');
  }
  if (!Array.isArray(m.sheets) || m.sheets.length > settings.max_sheets) {
    throw badReply('The isolated Excel reader returned an invalid extraction.');
  }
  const maxRow = Math.min(settings.max_rows_per_sheet, opts.maxRow ?? settings.max_rows_per_sheet);
  const maxCol = Math.min(settings.max_columns_per_sheet, opts.maxCol ?? settings.max_columns_per_sheet);
  let cellsTotal = 0;
  const sheets: ExcelReadSheet[] = [];
  for (const rawSheet of m.sheets as Record<string, unknown>[]) {
    if (!rawSheet || typeof rawSheet.name !== 'string' || !sheetNames.includes(rawSheet.name)) {
      throw badReply('The isolated Excel reader returned a sheet outside the workbook.');
    }
    if (!Array.isArray(rawSheet.rows)) throw badReply('The isolated Excel reader returned invalid rows.');
    const rows = new Map<number, Map<string, ExcelReadCell>>();
    for (const entry of rawSheet.rows as unknown[]) {
      if (!Array.isArray(entry) || entry.length !== 2) throw badReply('The isolated Excel reader returned invalid rows.');
      const [rowNo, rawCells] = entry as [unknown, unknown];
      if (typeof rowNo !== 'number' || !Number.isInteger(rowNo) || rowNo < 1 || rowNo > maxRow || !Array.isArray(rawCells)) {
        throw overReply('A sheet is beyond the row limits in Settings > Data > Imports > Excel security.');
      }
      const cells = new Map<string, ExcelReadCell>();
      for (const pair of rawCells as unknown[]) {
        if (!Array.isArray(pair) || pair.length !== 2) throw badReply('The isolated Excel reader returned invalid cells.');
        const [letter, rawCell] = pair as [unknown, unknown];
        if (typeof letter !== 'string' || !/^[A-Z]{1,3}$/.test(letter) || !rawCell || typeof rawCell !== 'object') {
          throw badReply('The isolated Excel reader returned invalid cells.');
        }
        let col = 0;
        for (const ch of letter) col = col * 26 + (ch.charCodeAt(0) - 64);
        if (col < 1 || col > maxCol) {
          throw overReply('A sheet is beyond the column limits in Settings > Data > Imports > Excel security.');
        }
        cellsTotal += 1;
        if (cellsTotal > settings.max_cells_total) {
          throw overReply(`The workbook has more than ${settings.max_cells_total} filled cells (Settings > Data > Imports > Excel security).`);
        }
        const cell = { ...(rawCell as Record<string, unknown>) } as unknown as ExcelReadCell & { value: unknown };
        const v = cell.value as { __excelDate?: unknown } | null;
        if (v && typeof v === 'object' && '__excelDate' in v) {
          const d = new Date(String(v.__excelDate));
          if (Number.isNaN(d.getTime())) throw badReply('The isolated Excel reader returned an invalid date cell.');
          cell.value = d;
        } else if (v !== null && typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
          throw badReply('The isolated Excel reader returned an invalid cell value.');
        }
        if (typeof cell.value === 'string' && cell.value.length > settings.max_cell_chars) {
          throw overReply(`A cell is longer than ${settings.max_cell_chars} characters (Settings > Data > Imports > Excel security).`);
        }
        for (const key of ['formulaText', 'sharedFormula', 'hyperlink', 'numFmt'] as const) {
          const s = (cell as unknown as Record<string, unknown>)[key];
          if (s !== undefined && (typeof s !== 'string' || s.length > 32767)) {
            throw badReply('The isolated Excel reader returned an invalid cell.');
          }
        }
        if (cell.richText !== undefined) {
          if (!Array.isArray(cell.richText) || cell.richText.length > 10000
            || cell.richText.some((r) => !r || typeof r.text !== 'string')
            || cell.richText.reduce((n, r) => n + r.text.length, 0) > settings.max_cell_chars) {
            throw overReply(`A cell is longer than ${settings.max_cell_chars} characters (Settings > Data > Imports > Excel security).`);
          }
        }
        cells.set(letter, cell as ExcelReadCell);
      }
      if (cells.size) rows.set(rowNo, cells);
    }
    const sheet = { ...(rawSheet as Record<string, unknown>) } as unknown as ExcelReadSheet & Record<string, unknown>;
    sheet.rows = rows;
    const heights = (rawSheet as Record<string, unknown>).rowHeights;
    sheet.rowHeights = Array.isArray(heights)
      ? new Map((heights as [number, number][]).filter(([n, h]) => Number.isInteger(n) && n >= 1 && n <= maxRow && typeof h === 'number'))
      : undefined;
    if (Array.isArray(sheet.columns)) {
      sheet.columns = sheet.columns.map((c) => c ?? undefined);
    }
    if (!Array.isArray(sheet.merges)) sheet.merges = [];
    if (!Array.isArray(sheet.validations)) sheet.validations = [];
    sheets.push(sheet as ExcelReadSheet);
  }
  return {
    sheets,
    sheetNames: sheetNames as string[],
    properties: cleanRecord(m.properties),
    identity: cleanRecord(m.identity),
    structureProtected: m.structureProtected === true,
  };
}

async function runReader(
  buf: Buffer,
  settings: ExcelSecuritySettings,
  opts: WorkbookExtractOptions,
  extract: boolean,
): Promise<ExtractedWorkbook> {
  const started = Date.now();
  await acquire(settings);
  try {
    return await new Promise<ExtractedWorkbook>((resolve, reject) => {
      const cpuLimitMs = Math.max(1, Math.min(settings.worker_cpu_ms, settings.worker_timeout_ms));
      const outputCap = maxOutputBytes(settings, extract);
      const limits = {
        extract,
        fileName: (opts.fileName ?? 'workbook.xlsx').slice(0, 255),
        sheets: opts.sheets,
        maxRow: opts.maxRow,
        maxCol: opts.maxCol,
        legacy: opts.legacyMasterCompare === true,
        reportFormulas: opts.reportFormulas !== false,
        maxSheets: settings.max_sheets,
        maxRows: settings.max_rows_per_sheet,
        maxColumns: settings.max_columns_per_sheet,
        maxCellsTotal: settings.max_cells_total,
        maxCellChars: settings.max_cell_chars,
        maxFileBytes: settings.max_file_bytes,
        maxUncompressedBytes: settings.max_uncompressed_bytes,
        maxEntries: settings.max_entries,
        maxInputBytes: Math.max(settings.max_file_bytes, settings.max_uncompressed_bytes),
        maxOutputBytes: outputCap,
      };
      let child: ChildProcess;
      try {
        const engine = excelEnginePath();
        child = spawn(
          process.execPath,
          [
            `--max-old-space-size=${Math.max(16, settings.worker_memory_mb)}`,
            `--max-semi-space-size=${Math.max(4, Math.floor(settings.worker_memory_mb / 8))}`,
            '--stack-size=4096',
            '--v8-pool-size=1',
            '-e', READER_SOURCE,
            JSON.stringify(limits),
            engine.enginePath,
            engine.tsLoaderPath ?? '',
          ],
          {
            cwd: tmpdir(),
            detached: true, // own process group: a limit kills the reader and anything it spawned
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
            // No inherited environment: the reader never sees database, signing or session secrets.
            env: { UV_THREADPOOL_SIZE: '1', NODE_NO_WARNINGS: '1' },
          },
        );
      } catch (e) {
        reject(new ExcelWorkerError('unavailable', `The isolated Excel reader could not start: ${String((e as Error).message).slice(0, 200)}`));
        return;
      }

      let settled = false;
      let killReason: ExcelWorkerError | null = null;
      const out: Buffer[] = [];
      let outBytes = 0;
      const killGroup = (): void => {
        try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
      };
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(wallTimer);
        clearInterval(pollTimer);
        killGroup();
        fn();
      };
      const refuse = (code: ExcelWorkerError['code'], message: string): void => {
        if (!killReason) killReason = new ExcelWorkerError(code, message);
        killGroup();
      };

      const wallTimer = setTimeout(() => refuse(
        'timeout',
        `The workbook took too long to check (over ${Math.round(settings.worker_timeout_ms / 1000)} seconds) and was refused. Split it or save it as values only.`,
      ), Math.max(1, settings.worker_timeout_ms));

      const pollTimer = setInterval(() => {
        if (!child.pid || killReason) return;
        const cpu = childCpuMs(child.pid);
        if (cpu !== null && cpu > cpuLimitMs) {
          refuse('cpu', 'The workbook used more processor time to check than the limit in Settings > Data > Imports > Excel security allows, and was refused.');
          return;
        }
        const rss = childRssMb(child.pid);
        if (rss !== null && rss > settings.worker_rss_mb) {
          refuse('memory', 'The workbook needs more memory to check than the limit in Settings > Data > Imports > Excel security allows, and was refused.');
        }
      }, 20);
      pollTimer.unref?.();

      child.stdout?.on('data', (c: Buffer) => {
        outBytes += c.length;
        if (outBytes > outputCap) {
          refuse('limits', 'The workbook check produced more output than allowed and the file was refused.');
          return;
        }
        out.push(c);
      });
      let errTail = '';
      child.stderr?.on('data', (c: Buffer) => {
        // Drained so the reader never blocks on a full pipe; only a capped tail is kept, solely to
        // recognise a heap-exhaustion abort. Parser noise never reaches the API log.
        errTail = (errTail + c.toString('utf8')).slice(-4096);
      });
      child.stdin?.on('error', () => { /* reader died first; the exit handler reports it */ });
      child.once('error', (e) => finish(() => reject(
        killReason ?? new ExcelWorkerError('unavailable', `The isolated Excel reader could not start: ${String(e.message).slice(0, 200)}`),
      )));
      child.once('exit', (code, signal) => finish(() => {
        if (killReason) { reject(killReason); return; }
        let reply: ReaderReply | null;
        try { reply = JSON.parse(Buffer.concat(out).toString('utf8')) as ReaderReply; } catch { reply = null; }
        if (!reply) {
          // No inventory and no clean exit: the reader was stopped by its heap cap or crashed.
          const memory = signal === 'SIGKILL' || code === 134
            || /heap out of memory|allocation failed|out of memory/i.test(errTail);
          reject(new ExcelWorkerError(
            memory ? 'memory' : 'parse',
            memory
              ? 'The workbook needs more memory to check than the limit in Settings > Data > Imports > Excel security allows, and was refused.'
              : 'The workbook could not be parsed.',
          ));
          return;
        }
        if (!reply.ok) {
          const code2 = reply.code === 'limits' || reply.code === 'memory' ? reply.code : 'parse';
          reject(new ExcelWorkerError(code2, reply.message ?? 'The workbook could not be parsed.', reply.reason, reply.detail, reply.logged));
          return;
        }
        // Where /proc polling is unavailable the child's own accounting still enforces the CPU cap.
        if ((reply.cpu_ms ?? 0) > cpuLimitMs) {
          reject(new ExcelWorkerError('cpu', 'The workbook used more processor time to check than the limit in Settings > Data > Imports > Excel security allows, and was refused.'));
          return;
        }
        if ((reply.peak_rss_mb ?? 0) > settings.worker_rss_mb) {
          reject(new ExcelWorkerError('memory', 'The workbook needs more memory to check than the limit in Settings > Data > Imports > Excel security allows, and was refused.'));
          return;
        }
        let read: ExcelReadWorkbook;
        try {
          read = extract
            ? decodeModel(reply.model, settings, opts)
            : { sheets: [], sheetNames: (reply.sheets ?? []).map((s) => s.name), properties: {}, identity: {}, structureProtected: false };
        } catch (e) {
          reject(e instanceof ExcelWorkerError ? e : badReply('The isolated Excel reader returned an invalid extraction.'));
          return;
        }
        resolve({
          sheets: reply.sheets ?? [],
          cells_total: reply.cells_total ?? 0,
          formula_cells: reply.formula_cells ?? 0,
          cpu_ms: reply.cpu_ms ?? 0,
          peak_rss_mb: reply.peak_rss_mb ?? 0,
          duration_ms: Date.now() - started,
          read,
        });
      }));

      child.stdin?.end(buf);
    });
  } finally {
    release();
  }
}

/**
 * Guards, parses and extracts the workbook once inside the isolated reader process and returns the
 * inventory plus the extracted values. This is the only parse an uploaded workbook ever gets: the
 * caller builds its model from `read` and never re-parses the bytes in the API process. Throws
 * ExcelWorkerError when any resource limit kills the reader, when the workbook is outside the
 * settings limits, or when the file cannot be parsed at all.
 */
export async function extractWorkbookInWorker(
  buf: Buffer,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
  opts: WorkbookExtractOptions = {},
): Promise<ExtractedWorkbook> {
  return runReader(buf, settings, opts, true);
}

/**
 * Parses the workbook once inside the isolated reader process and returns its inventory only.
 * Surfaces that need the values use `extractWorkbookInWorker` and consume that single parse.
 */
export async function probeWorkbookInWorker(
  buf: Buffer,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
  opts: WorkbookExtractOptions = {},
): Promise<WorkbookProbe> {
  const { sheets, cells_total, formula_cells, cpu_ms, peak_rss_mb, duration_ms } = await runReader(buf, settings, opts, false);
  return { sheets, cells_total, formula_cells, cpu_ms, peak_rss_mb, duration_ms };
}
