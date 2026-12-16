import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { excelSecuritySettings, type ExcelSecuritySettings } from './excel-security';

/**
 * Isolated workbook probing (item 6, Ahmed 2026-12-16). The first full parse of an uploaded workbook
 * happens in a separate worker thread with hard memory limits and a wall-clock timeout that terminates
 * the worker: a crafted file that makes the parser expand, loop or allocate dies in the worker, never
 * in the API process. Only when the probe returns the sheet inventory inside the settings limits does
 * the import engine parse the file itself. At most two probes run at once, so uploads cannot starve
 * the process of threads either.
 */
export interface WorkbookProbe {
  sheets: { name: string; row_count: number; column_count: number }[];
  duration_ms: number;
}

export class ExcelWorkerError extends Error {
  constructor(public readonly code: 'timeout' | 'memory' | 'parse' | 'limits', message: string) {
    super(message);
    this.name = 'ExcelWorkerError';
  }
}

const MAX_CONCURRENT = 2;
let running = 0;
const waiters: (() => void)[] = [];

async function acquire(timeoutMs: number): Promise<void> {
  if (running < MAX_CONCURRENT) { running += 1; return; }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ExcelWorkerError('timeout', 'Too many workbooks are being checked at once: try again in a moment.')), timeoutMs);
    waiters.push(() => { clearTimeout(timer); resolve(); });
  });
  running += 1;
}

function release(): void {
  running -= 1;
  const next = waiters.shift();
  if (next) next();
}

function excelJsPath(): string {
  try {
    return createRequire(__filename).resolve('exceljs');
  } catch {
    return createRequire(`${process.cwd()}/package.json`).resolve('exceljs');
  }
}

/** The probe program: plain JS, evaluated in the worker so it runs the same from source and from dist. */
const PROBE_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const ExcelJS = require(workerData.exceljsPath);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(workerData.buffer));
    const sheets = wb.worksheets.map((w) => ({
      name: w.name,
      row_count: w.rowCount || 0,
      column_count: w.columnCount || 0,
    }));
    parentPort.postMessage({ ok: true, sheets });
  } catch (e) {
    parentPort.postMessage({ ok: false, message: String((e && e.message) || e).slice(0, 300) });
  }
})();
`;

/**
 * Parses the workbook once inside the isolated worker and returns its sheet inventory.
 * Throws ExcelWorkerError on timeout (worker terminated), memory exhaustion, parse failure,
 * or a sheet inventory outside the settings limits.
 */
export async function probeWorkbookInWorker(
  buf: Buffer,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
): Promise<WorkbookProbe> {
  const started = Date.now();
  await acquire(settings.worker_timeout_ms);
  try {
    return await new Promise<WorkbookProbe>((resolve, reject) => {
      const worker = new Worker(PROBE_SOURCE, {
        eval: true,
        workerData: { buffer: new Uint8Array(buf), exceljsPath: excelJsPath() },
        resourceLimits: {
          maxOldGenerationSizeMb: settings.worker_memory_mb,
          maxYoungGenerationSizeMb: Math.max(16, Math.floor(settings.worker_memory_mb / 4)),
          stackSizeMb: 4,
          codeRangeSizeMb: 64,
        },
      });
      let settled = false;
      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate();
        fn();
      };
      const timer = setTimeout(() => finish(() => reject(new ExcelWorkerError(
        'timeout',
        `The workbook took too long to check (over ${Math.round(settings.worker_timeout_ms / 1000)} seconds) and was refused. Split it or save it as values only.`,
      ))), settings.worker_timeout_ms);
      worker.once('message', (msg: { ok: boolean; sheets?: WorkbookProbe['sheets']; message?: string }) => finish(() => {
        if (!msg.ok || !msg.sheets) {
          reject(new ExcelWorkerError('parse', msg.message ?? 'The workbook could not be parsed.'));
          return;
        }
        if (msg.sheets.length > settings.max_sheets) {
          reject(new ExcelWorkerError('limits', `The workbook has more than ${settings.max_sheets} sheets (Settings > Data > Imports > Excel security).`));
          return;
        }
        const over = msg.sheets.find((s) => s.row_count > settings.max_rows_per_sheet || s.column_count > settings.max_columns_per_sheet);
        if (over) {
          reject(new ExcelWorkerError('limits', `Sheet "${over.name.slice(0, 60)}" is beyond the row/column limits in Settings > Data > Imports > Excel security.`));
          return;
        }
        resolve({ sheets: msg.sheets, duration_ms: Date.now() - started });
      }));
      worker.once('error', (e: Error & { code?: string }) => finish(() => reject(new ExcelWorkerError(
        e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'parse',
        e.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? 'The workbook needs more memory to check than the limit in Settings > Data > Imports > Excel security allows, and was refused.'
          : String(e.message).slice(0, 300),
      ))));
      worker.once('exit', (code) => {
        if (!settled && code !== 0) {
          finish(() => reject(new ExcelWorkerError('memory', 'The workbook check was stopped by its memory limit and the file was refused.')));
        }
      });
    });
  } finally {
    release();
  }
}
