import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: every fixed screen tells a failed read from an empty one (audit 2026-12-04)
const pages: [string, string[]][] = [
  ['src/components/PhotoField.tsx', ['QueryError', 'onRetry']],
  ['src/pages/ReportBuilder.tsx', ['reports-saved-error']],
  ['src/pages/settings/MatrixSimulate.tsx', ['ms-matrix-error', 'ms-sites-error']],
  ['src/components/TaskRegisterFields.tsx', ['trf-defs-error']],
  ['src/components/RegisterFields.tsx', ['states.load_failed']],
  ['src/components/RegisterFieldTypes.tsx', ['states.load_failed']],
];
describe('page read states 6', () => {
  it.each(pages)('%s', (f, needles) => {
    const s = readFileSync(f, 'utf8');
    for (const n of needles) expect(s).toContain(n);
  });
});
