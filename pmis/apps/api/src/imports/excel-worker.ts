import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { excelEnginePath } from '../excel/excel-gateway';
import { excelSecuritySettings, type ExcelSecuritySettings } from './excel-security';

/**
 * Isolated workbook reading (item 6, Ahmed 2026-12-16). The first full parse of an uploaded workbook
 * runs in a SEPARATE PROCESS (never a thread of the API), spawned with a stripped environment, its
 * own process group and hard limits from Settings > Data > Imports > Excel security:
 *   - memory: V8 heap cap (--max-old-space-size = worker_memory_mb) plus a resident-memory ceiling
 *     (worker_rss_mb) watched from /proc; crossing either kills the whole process group;
 *   - CPU: worker_cpu_ms of processor time, watched from /proc/<pid>/stat and re-checked from the
 *     child's own resource usage on exit (the fallback where /proc does not exist);
 *   - wall time: worker_timeout_ms, after which the process group is SIGKILLed;
 *   - concurrency: at most worker_max_concurrent readers, a bounded queue
 *     (worker_queue_max) and a queue wait limit (worker_queue_timeout_ms), so uploads can neither
 *     starve the API of processes nor pile up unboundedly.
 * A crafted file that makes the parser expand, loop or allocate dies in that process alone; the API
 * process only ever receives a small JSON inventory (sheet names, row/column/cell counts) whose size
 * is capped, and only a clean inventory inside every settings limit lets the import engine read the
 * file. The child also enforces the sheet/row/column/cell-count/cell-length limits while it counts,
 * stopping as soon as one is crossed instead of walking the whole workbook.
 */
export interface WorkbookProbe {
  sheets: { name: string; row_count: number; column_count: number }[];
  cells_total: number;
  formula_cells: number;
  cpu_ms: number;
  peak_rss_mb: number;
  duration_ms: number;
}

export class ExcelWorkerError extends Error {
  constructor(
    public readonly code: 'timeout' | 'cpu' | 'memory' | 'queue' | 'parse' | 'limits' | 'unavailable',
    message: string,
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
 * The reader program: plain JS run by a fresh Node process, so it behaves the same from source and
 * from dist. It reads the workbook bytes from stdin, counts against the limits it is handed, and
 * prints exactly one JSON line. It has no environment (no database or signing secrets), no network
 * need and no writable home; its only input is the file and its only output the inventory.
 */
const PROBE_SOURCE = `
const limits = JSON.parse(process.argv[1]);
const chunks = [];
let inputBytes = 0;
process.stdin.on('data', (c) => {
  inputBytes += c.length;
  if (inputBytes > limits.maxInputBytes) { process.stdout.write(JSON.stringify({ ok: false, code: 'limits', message: 'The workbook is larger than the Excel security settings allow.' })); process.exit(0); }
  chunks.push(c);
});
process.stdin.on('end', async () => {
  const done = (obj) => {
    const usage = process.resourceUsage();
    obj.cpu_ms = Math.round((usage.userCPUTime + usage.systemCPUTime) / 1000);
    obj.peak_rss_mb = Math.round(process.platform === 'darwin' ? usage.maxRSS / 1048576 : usage.maxRSS / 1024);
    process.stdout.write(JSON.stringify(obj));
  };
  try {
    if (process.argv[3]) require(process.argv[3]);
    const engine = require(process.argv[2]);
    const read = engine.readExcelWorkbook(Buffer.concat(chunks), {
      reportFormulas: true,
      maxCells: limits.maxCellsTotal,
      guardLimits: {
        max_file_bytes: limits.maxInputBytes,
        max_sheets: limits.maxSheets,
        max_rows_per_sheet: limits.maxRows,
        max_columns_per_sheet: limits.maxColumns,
        max_cells_total: limits.maxCellsTotal,
        max_cell_chars: limits.maxCellChars,
      },
    });
    if (read.sheets.length > limits.maxSheets) {
      return done({ ok: false, code: 'limits', message: 'The workbook has more than ' + limits.maxSheets + ' sheets (Settings > Data > Imports > Excel security).' });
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
        }
      }
      if (rowCount > limits.maxRows || columnCount > limits.maxColumns) {
        return done({ ok: false, code: 'limits', message: 'Sheet "' + String(w.name).slice(0, 60) + '" is beyond the row/column limits in Settings > Data > Imports > Excel security.' });
      }
      if (over) return done({ ok: false, code: 'limits', message: over });
      sheets.push({ name: w.name, row_count: rowCount, column_count: columnCount });
    }
    done({ ok: true, sheets, cells_total: cellsTotal, formula_cells: formulaCells });
  } catch (e) {
    const message = String((e && e.message) || e).slice(0, 300);
    const memory = /heap out of memory|allocation failed|out of memory/i.test(message);
    done({ ok: false, code: memory ? 'memory' : e && e.code === 'size_or_rows_exceeded' ? 'limits' : 'parse', message });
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

const MAX_OUTPUT_BYTES = 1024 * 1024;

interface ProbeReply {
  ok: boolean;
  code?: string;
  message?: string;
  sheets?: WorkbookProbe['sheets'];
  cells_total?: number;
  formula_cells?: number;
  cpu_ms?: number;
  peak_rss_mb?: number;
}

/**
 * Parses the workbook once inside the isolated reader process and returns its inventory.
 * Throws ExcelWorkerError when any resource limit kills the reader, when the inventory is outside
 * the settings limits, or when the file cannot be parsed at all.
 */
export async function probeWorkbookInWorker(
  buf: Buffer,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
): Promise<WorkbookProbe> {
  const started = Date.now();
  await acquire(settings);
  try {
    return await new Promise<WorkbookProbe>((resolve, reject) => {
      const cpuLimitMs = Math.max(1, Math.min(settings.worker_cpu_ms, settings.worker_timeout_ms));
      const limits = {
        maxSheets: settings.max_sheets,
        maxRows: settings.max_rows_per_sheet,
        maxColumns: settings.max_columns_per_sheet,
        maxCellsTotal: settings.max_cells_total,
        maxCellChars: settings.max_cell_chars,
        maxInputBytes: Math.max(settings.max_file_bytes, settings.max_uncompressed_bytes),
      };
      let child: ChildProcess;
      try {
        child = spawn(
          process.execPath,
          [
            `--max-old-space-size=${Math.max(16, settings.worker_memory_mb)}`,
            `--max-semi-space-size=${Math.max(4, Math.floor(settings.worker_memory_mb / 8))}`,
            '--stack-size=4096',
            '--v8-pool-size=1',
            '-e', PROBE_SOURCE,
            JSON.stringify(limits),
            excelEnginePath().enginePath,
            excelEnginePath().tsLoaderPath ?? '',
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
        if (outBytes > MAX_OUTPUT_BYTES) {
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
        let reply: ProbeReply | null = null;
        try { reply = JSON.parse(Buffer.concat(out).toString('utf8')) as ProbeReply; } catch { reply = null; }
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
          reject(new ExcelWorkerError(code2, reply.message ?? 'The workbook could not be parsed.'));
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
        resolve({
          sheets: reply.sheets ?? [],
          cells_total: reply.cells_total ?? 0,
          formula_cells: reply.formula_cells ?? 0,
          cpu_ms: reply.cpu_ms ?? 0,
          peak_rss_mb: reply.peak_rss_mb ?? 0,
          duration_ms: Date.now() - started,
        });
      }));

      child.stdin?.end(buf);
    });
  } finally {
    release();
  }
}
