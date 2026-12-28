// SET-20 CI: refuse a registry label without Arabic letters unless it is an
// allowed product name, an English label equal to the key, or a schema field
// without label_ar/label_en. Reads a JSON export of editor labels on stdin/file.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ALLOWED = new Set(['PMI', 'PRINCE2', 'CPI', 'CV', 'SPI', 'FAC', 'PAC', 'RFC', 'RFI', 'ERP', 'SLA']);
const arabic = (v) => /[؀-ۿ]/.test(v ?? '');

export function labelProblems(rows) {
  const bad = [];
  for (const r of rows) {
    if (!arabic(r.label_ar) && !ALLOWED.has((r.label_ar ?? '').trim())) bad.push(`${r.key}: label_ar`);
    if ((r.label_en ?? '') === r.key) bad.push(`${r.key}: label_en is the key`);
    for (const [field, spec] of Object.entries(r.schema ?? {})) {
      if (!arabic(spec?.label_ar) || !(spec?.label_en ?? '')) bad.push(`${r.key}.${field}: schema label`);
    }
    for (const opt of r.enum_options ?? []) {
      if (!arabic(opt?.label_ar) || !(opt?.label_en ?? '')) bad.push(`${r.key}: enum option label`);
    }
  }
  return bad;
}

function main() {
  const rows = JSON.parse(readFileSync(process.argv[2] ?? '/dev/stdin', 'utf8'));
  const bad = labelProblems(rows);
  if (bad.length) { console.error('Label gaps:\n' + bad.join('\n')); process.exit(1); }
  console.log('settings-labels: ok');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
