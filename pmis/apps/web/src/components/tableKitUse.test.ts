import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// N-019: WideTable and DocumentsGrid take their column tracks, frozen columns and row padding from TableKit
describe('TableKit is the one source for pin and row padding', () => {
  it('WideTable pins through TableKit', () => {
    const s = readFileSync('src/components/WideTable.tsx', 'utf8');
    expect(s).toContain("from '@/components/TableKit'");
    expect(s).toContain('pin(');
    expect(s).toContain('tracks(');
    expect(s).not.toMatch(/<(table|thead|tbody|tr|td|th)[\s>]/);
  });
  it('DocumentsGrid pins and pads through TableKit', () => {
    const s = readFileSync('src/components/DocumentsGrid.tsx', 'utf8');
    expect(s).toContain('pin(');
    expect(s).toContain('rowPad(');
    expect(s).toContain('tracks(');
    expect(s).not.toMatch(/<(table|thead|tbody|tr|td|th)[\s>]/);
  });
  it('the wide table strips direction marks from the text it shows', () => {
    const s = readFileSync('src/components/WideTable.tsx', 'utf8');
    expect(s).toContain('noMarks(x.text)');
  });
});
