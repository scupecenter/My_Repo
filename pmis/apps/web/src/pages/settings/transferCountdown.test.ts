import { describe, expect, it } from 'vitest';
import { transferCountdownRemaining, TRANSFER_COUNTDOWN_SECONDS } from './transferCountdown';

/** C1-11 (migration 10302): the import countdown on the web, the same 10 seconds the server enforces. */
describe('transferCountdown', () => {
  it('counts down from 10 and never below zero', () => {
    expect(TRANSFER_COUNTDOWN_SECONDS).toBe(10);
    expect(transferCountdownRemaining('2026-12-12T00:00:00.000Z', new Date('2026-12-12T00:00:00.000Z'))).toBe(10);
    expect(transferCountdownRemaining('2026-12-12T00:00:00.000Z', new Date('2026-12-12T00:00:07.000Z'))).toBe(3);
    expect(transferCountdownRemaining('2026-12-12T00:00:00.000Z', new Date('2026-12-12T00:00:10.000Z'))).toBe(0);
    expect(transferCountdownRemaining('2026-12-12T00:00:00.000Z', new Date('2026-12-12T00:01:00.000Z'))).toBe(0);
    expect(transferCountdownRemaining('not-a-date')).toBe(10);
  });
});
