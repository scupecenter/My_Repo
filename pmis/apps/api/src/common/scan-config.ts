/**
 * Virus-scanner connection (MALWARE_SCAN / CLAMD_SOCKET / CLAMD_HOST /
 * CLAMD_PORT / CLAMD_TIMEOUT_MS / SCAN_FAILURE): infrastructure addressing
 * for the clamd daemon, parsed once by loadConfig and installed here at
 * bootstrap (app.factory), the same pattern as host-allowlist. The Excel
 * upload gate builds its scanner from this state instead of reading the
 * environment itself, so it always matches the scanner document storage
 * builds from the same configuration. Whether a scan is required and what
 * a failure means stay functional settings (imports.excel_security).
 */
/** Structural twin of config/config ScanConfig (kept local so common/
 * never imports config/ and no import cycle forms). */
export interface ScanConfig {
  mode: 'off' | 'clamd';
  socket?: string;
  host: string;
  port: number;
  timeoutMs: number;
  onFailure: 'fail_closed' | 'fail_open';
}

let scan: ScanConfig = { mode: 'off', host: '127.0.0.1', port: 3310, timeoutMs: 120_000, onFailure: 'fail_closed' };

export function configureScanConfig(config: ScanConfig): void {
  scan = { ...config };
}

export function scanConfig(): ScanConfig {
  return scan;
}
