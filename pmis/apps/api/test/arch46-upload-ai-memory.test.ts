import { describe, expect, it } from 'vitest';
import {
  HeavyPayloadBudget, OPS_LIMIT_DEFAULTS, applyLimits, heavyReservationBytes,
  parserLimitBytes, resetLimits,
} from '../src/common/ops-limits';

/**
 * ARCH46-24: upload/AI memory exhaustion. Parser ceilings and the in-flight
 * heavy-payload budget are Settings > Security > Limits values (0 removes a
 * ceiling/cap); the budget refuses before a body is read, so a refusal
 * allocates nothing and writes nothing. Pure/unit level; the wiring is the
 * pre-parser middleware in app.factory.
 */
describe('upload/AI memory settings (ARCH46-24)', () => {
  it('ships the exact ceilings the code used before as defaults', () => {
    expect(OPS_LIMIT_DEFAULTS['upload.json_max_kb']).toBe(100);
    expect(OPS_LIMIT_DEFAULTS['upload.ai_doc_json_max_mb']).toBe(15);
    expect(OPS_LIMIT_DEFAULTS['upload.ai_visual_json_max_mb']).toBe(56);
    expect(OPS_LIMIT_DEFAULTS['upload.inbound_file_max_mb']).toBe(8);
    expect(OPS_LIMIT_DEFAULTS['upload.heavy_threshold_kb']).toBe(1024);
    expect(OPS_LIMIT_DEFAULTS['upload.heavy_max_concurrent']).toBe(8);
    expect(OPS_LIMIT_DEFAULTS['upload.heavy_memory_budget_mb']).toBe(256);
  });

  it('a positive ceiling is exact bytes; 0 or negative falls back to the shipped default floor', () => {
    expect(parserLimitBytes(100, 1024, 100)).toBe(102_400);
    expect(parserLimitBytes(56, 1024 * 1024, 56)).toBe(56 * 1024 * 1024);
    expect(parserLimitBytes(0, 1024, 100)).toBe(102_400);
    expect(parserLimitBytes(-5, 1024, 100)).toBe(102_400);
  });

  it('only declared payloads over the threshold reserve; chunked heavy types reserve the ceiling', () => {
    resetLimits();
    expect(heavyReservationBytes('1024', 'application/json', 64)).toBeNull();
    expect(heavyReservationBytes(String(1024 * 1024), 'application/json', 64)).toBeNull();
    expect(heavyReservationBytes(String(2 * 1024 * 1024), 'application/json', 64)).toBe(2 * 1024 * 1024);
    expect(heavyReservationBytes(undefined, 'multipart/form-data; boundary=x', 5_000_000)).toBe(5_000_000);
    expect(heavyReservationBytes(undefined, 'application/octet-stream', 5_000_000)).toBe(5_000_000);
    expect(heavyReservationBytes(undefined, 'application/json', 5_000_000)).toBeNull();
    expect(heavyReservationBytes('not-a-number', 'application/json', 5_000_000)).toBeNull();
    applyLimits({ 'upload.heavy_threshold_kb': 0 }, ['upload.heavy_threshold_kb']);
    // 0 falls back to the shipped 1024 KiB threshold; it never reserves everything.
    expect(heavyReservationBytes('1', 'application/json', 64)).toBeNull();
    applyLimits({ 'upload.heavy_threshold_kb': 1 }, ['upload.heavy_threshold_kb']);
    expect(heavyReservationBytes('2048', 'application/json', 64)).toBe(2048);
    resetLimits();
  });
});

describe('heavy-payload budget (ARCH46-24)', () => {
  it('refuses past the byte budget and recovers on release; release is idempotent', () => {
    const budget = new HeavyPayloadBudget(() => ({ maxConcurrent: 0, budgetBytes: 100 }));
    const a = budget.tryAcquire(60);
    expect(a).not.toBeNull();
    expect(budget.tryAcquire(41)).toBeNull();
    const b = budget.tryAcquire(40);
    expect(b).not.toBeNull();
    expect(budget.snapshot()).toEqual({ inFlight: 2, reservedBytes: 100 });
    a!();
    a!();
    expect(budget.snapshot()).toEqual({ inFlight: 1, reservedBytes: 40 });
    const c = budget.tryAcquire(60);
    expect(c).not.toBeNull();
    b!();
    c!();
    expect(budget.snapshot()).toEqual({ inFlight: 0, reservedBytes: 0 });
  });

  it('refuses past the concurrency cap even with bytes to spare', () => {
    const budget = new HeavyPayloadBudget(() => ({ maxConcurrent: 2, budgetBytes: 0 }));
    const a = budget.tryAcquire(1);
    const b = budget.tryAcquire(1);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(budget.tryAcquire(1)).toBeNull();
    a!();
    expect(budget.tryAcquire(1)).not.toBeNull();
    b!();
  });

  it('caps of 0 remove both limits (admin choice)', () => {
    const budget = new HeavyPayloadBudget(() => ({ maxConcurrent: 0, budgetBytes: 0 }));
    const releases = Array.from({ length: 50 }, () => budget.tryAcquire(500 * 1024 * 1024));
    expect(releases.every((r) => r !== null)).toBe(true);
    for (const r of releases) r!();
    expect(budget.snapshot()).toEqual({ inFlight: 0, reservedBytes: 0 });
  });

  it('a single payload larger than the whole budget refuses cleanly', () => {
    const budget = new HeavyPayloadBudget(() => ({ maxConcurrent: 8, budgetBytes: 10 }));
    expect(budget.tryAcquire(11)).toBeNull();
    expect(budget.snapshot()).toEqual({ inFlight: 0, reservedBytes: 0 });
  });
});
