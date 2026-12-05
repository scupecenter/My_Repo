import { describe, expect, it } from 'vitest';
import { progressGroupsPutSchema } from '../src/dashboard/progress-groups-settings.schema';

describe('progressGroupsPutSchema', () => {
  it('accepts a grouping with weights, or none', () => {
    expect(progressGroupsPutSchema.safeParse({ reason: 'tune', group: 'contractor', weights: { MS1: 5, MS6: 20 } }).success).toBe(true);
    expect(progressGroupsPutSchema.safeParse({ reason: 'tune', group: 'region', weights: {} }).success).toBe(true);
  });
  it('refuses a bad group, weight or extra key', () => {
    expect(progressGroupsPutSchema.safeParse({ reason: 'tune', group: 'cluster', weights: {} }).success).toBe(false);
    expect(progressGroupsPutSchema.safeParse({ reason: 'tune', group: 'region', weights: { MS1: 0 } }).success).toBe(false);
    expect(progressGroupsPutSchema.safeParse({ reason: 'tune', group: 'region', weights: { MS1: 101 } }).success).toBe(false);
    expect(progressGroupsPutSchema.safeParse({ reason: 'tune', group: 'region', weights: {}, extra: 1 }).success).toBe(false);
    expect(progressGroupsPutSchema.safeParse({ reason: 'x', group: 'region', weights: {} }).success).toBe(false);
  });
});
