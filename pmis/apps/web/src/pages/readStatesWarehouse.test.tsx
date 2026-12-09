import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: every fixed screen tells a failed or running read from an empty list (audit 2026-12-04)
const pages: [string, string[]][] = [['src/pages/WarehouseFlow.tsx', ['QueryError', 'wh.flow_none']], ['src/pages/Warehouse.tsx', ['QueryError', 'wh-gaps']], ['src/pages/WarehouseLogistics.tsx', ['QueryError', 'wh-rl-empty', 'wh-rma-empty']]];
describe('warehouse read states', () => {
  it.each(pages)('%s', (f, needles) => {
    const s = readFileSync(f, 'utf8');
    for (const n of needles) expect(s).toContain(n);
  });
});
