import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// REG-NEW-TRIG-CHAIN: require_upload is the mandatory document slots of the opened draft; the spec must say so and must not promise an approval gate.
const spec = readFileSync(resolve(__dirname, '../../../docs/plans/specs/link-rule-state-event.md'), 'utf8');
describe('link rule spec: upload-required', () => {
  it('names the mandatory document slots and adds no approval gate', () => {
    expect(spec).toContain('mandatory document slots');
    expect(spec).toContain('No gate on any approval is added');
  });
});
