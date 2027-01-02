import { afterEach, describe, expect, it } from 'vitest';
import { applyLimits, capUploadBytes, resetLimits } from '../src/common/ops-limits';

/** Item 24 (migration 1581): upload.max_mb only lowers a cap; 0 changes nothing. */
describe('capUploadBytes', () => {
  afterEach(() => resetLimits());
  it('leaves every cap as it is by default', () => {
    expect(capUploadBytes(3_000_000)).toBe(3_000_000);
    expect(capUploadBytes(200 * 1024 * 1024)).toBe(200 * 1024 * 1024);
  });
  it('lowers a cap above the setting and never raises a cap below it', () => {
    applyLimits({ 'upload.max_mb': 10 }, ['upload.max_mb']);
    expect(capUploadBytes(200 * 1024 * 1024)).toBe(10 * 1024 * 1024);
    expect(capUploadBytes(256 * 1024)).toBe(256 * 1024);
  });
});
