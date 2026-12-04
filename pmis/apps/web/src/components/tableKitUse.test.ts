import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// N-019: WideTable and DocumentsGrid take their frozen columns and row padding from TableKit
describe('TableKit is the one source for pin and row padding', () => {
  it('WideTable pins through TableKit', () => {
    const s = readFileSync('src/components/WideTable.tsx', 'utf8');
    expect(s).toContain("from '@/components/TableKit'");
    expect(s).toContain('pin(');
  });
  it('DocumentsGrid pins and pads through TableKit', () => {
    const s = readFileSync('src/components/DocumentsGrid.tsx', 'utf8');
    expect(s).toContain('pin(');
    expect(s).toContain('rowPad(');
  });
});
