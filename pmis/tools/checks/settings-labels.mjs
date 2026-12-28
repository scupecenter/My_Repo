// SET-20 CI: refuse a registry label without Arabic letters unless it is an
// allowed product name. Reads a JSON export of editor labels on stdin/file.
import { readFileSync } from 'node:fs';
const ALLOWED = new Set(['PMI', 'PRINCE2', 'CPI', 'CV', 'SPI', 'FAC', 'PAC', 'RFC', 'RFI', 'ERP', 'SLA']);
const rows = JSON.parse(readFileSync(process.argv[2] ?? '/dev/stdin', 'utf8'));
const bad = rows.filter((r) => !/[؀-ۿ]/.test(r.label_ar ?? '') && !ALLOWED.has((r.label_ar ?? '').trim()));
if (bad.length) { console.error('Labels without Arabic:\n' + bad.map((r) => r.key).join('\n')); process.exit(1); }
console.log('settings-labels: ok');
