import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// N-018: the eight form dialogs use the standard FormDialog frame, not their own Dialog.Root
const files = [
  'src/components/RejectDialog.tsx',
  'src/components/AdminApproveDialog.tsx',
  'src/components/DocSlots.tsx',
  'src/pages/Matrix.tsx',
  'src/pages/Reconciliation.tsx',
  'src/pages/Register.tsx',
];
describe('standard dialog frame', () => {
  it.each(files)('%s uses FormDialog', (f) => {
    expect(readFileSync(f, 'utf8')).toContain('<FormDialog');
  });
  it('the moved dialogs no longer open their own Dialog.Content', () => {
    for (const f of ['src/components/RejectDialog.tsx', 'src/components/AdminApproveDialog.tsx', 'src/components/DocSlots.tsx', 'src/pages/Matrix.tsx', 'src/pages/Reconciliation.tsx']) {
      expect(readFileSync(f, 'utf8')).not.toContain('<Dialog.Content');
    }
  });
});
