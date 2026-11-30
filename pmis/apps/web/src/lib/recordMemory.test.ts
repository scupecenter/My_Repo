import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportRecordMemory, hydrateRecordMemory, setRecordMemoryPersist, useRecordMemory } from './recordMemory';
import { PINNED_RECORDS_MAX, RECENT_RECORDS_MAX, clearRecentRecords, recordChanged, resetRecordMemory, siteSignature, togglePinRecord, visitRecord, type RecRef } from './recordMemory';

const rec = (n: number): RecRef => ({ kind: 'site', id: `id-${n}`, code: `TR${n}`, name: `Site ${n}`, path: `/sites/id-${n}` });
let latest: ReturnType<typeof snapshot>;
// Live state is in the store (server-backed); the legacy keys are frozen artifacts for the explicit migration choice only.
function snapshot() { return renderHook(() => useRecordMemory()).result.current; }

describe('pins, recents and the changed dot', () => {
  beforeEach(() => resetRecordMemory());

  it('keeps the newest first, no duplicates, and at most the limit', () => {
    for (let i = 1; i <= RECENT_RECORDS_MAX + 3; i++) visitRecord(rec(i), 's');
    visitRecord(rec(5), 's');
    latest = snapshot();
    expect(latest.recent).toHaveLength(RECENT_RECORDS_MAX);
    expect(latest.recent[0]!.id).toBe('id-5');
    expect(new Set(latest.recent.map((r) => r.id)).size).toBe(RECENT_RECORDS_MAX);
  });

  it('pins up to the limit and unpins', () => {
    for (let i = 1; i <= PINNED_RECORDS_MAX + 2; i++) togglePinRecord(rec(i), 's');
    expect(snapshot().pins).toHaveLength(PINNED_RECORDS_MAX);
    togglePinRecord(rec(1), 's');
    expect(snapshot().pins.some((p) => p.id === 'id-1')).toBe(false);
  });

  it('the signature changes when something the person would notice changes, and the visit refreshes it', () => {
    const a = siteSignature({ overall_status: 'in_progress', late_task_count: 0 });
    const b = siteSignature({ overall_status: 'in_progress', late_task_count: 2 });
    expect(a).not.toBe(b);
    visitRecord(rec(1), a);
    const m = snapshot();
    expect(recordChanged(m, 'id-1', a)).toBe(false);
    expect(recordChanged(m, 'id-1', b)).toBe(true);
    expect(recordChanged(m, 'never-opened', b)).toBe(false);
    visitRecord(rec(1), b);
    expect(recordChanged(snapshot(), 'id-1', b)).toBe(false);
  });

  it('clearing the recent list keeps the pins', () => {
    togglePinRecord(rec(1), 's');
    visitRecord(rec(2), 's');
    clearRecentRecords();
    expect(snapshot().recent).toHaveLength(0);
    expect(snapshot().pins).toHaveLength(1);
  });
});

describe('UX-13 phase 3: server side record memory', () => {
  beforeEach(() => { resetRecordMemory(); setRecordMemoryPersist(null); });
  it('sends every change to the persist hook, and a hydrate from the server does not send it back', () => {
    const persist = vi.fn();
    setRecordMemoryPersist(persist);
    visitRecord(rec(1), 's');
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist.mock.calls[0]![0].recent[0].id).toBe('id-1');
    hydrateRecordMemory({ pins: [rec(2)], recent: [rec(3), { kind: 'x' }], seen: { 'id-2': 'sig', bad: 5 } });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(snapshot().pins.map((p) => p.id)).toEqual(['id-2']);
    expect(snapshot().recent.map((p) => p.id)).toEqual(['id-3']);
    setRecordMemoryPersist(null);
  });
  it('exports only the frozen legacy browser store, and only for the explicit migration choice', () => {
    expect(exportRecordMemory()).toBeNull();
    visitRecord(rec(1), 's');
    expect(exportRecordMemory()).toBeNull(); // a live visit never writes the legacy keys
    localStorage.setItem('pmis.records.recent', JSON.stringify([rec(7)]));
    expect(exportRecordMemory()?.recent?.[0]?.id).toBe('id-7');
  });
});
