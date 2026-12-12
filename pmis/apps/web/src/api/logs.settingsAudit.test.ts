import { beforeEach, describe, expect, it, vi } from 'vitest';

/** C2-5: the settings-audit export helper chooses between a download, a job and a refusal. */
const mockGet = vi.fn();
const mockPost = vi.fn();
const mockDownload = vi.fn();
vi.mock('./client', async (importOriginal) => {
  const o = await importOriginal<typeof import('./client')>();
  return { ...o, api: { ...o.api, get: mockGet, post: mockPost }, downloadFile: mockDownload };
});
Object.defineProperty(globalThis, 'crypto', {
  value: { randomUUID: () => '00000000-0000-4000-8000-000000000000' },
  configurable: true,
});

import { exportSettingsAudit } from './logs';

describe('exportSettingsAudit (C2-5)', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockDownload.mockReset();
    mockDownload.mockResolvedValue('settings-audit-20261212.json');
  });

  it('downloads at once when the probe says the export fits the cap', async () => {
    mockGet.mockResolvedValue({ row_count: 3, max_rows: 100000, async_required: false, section_narrowed: false });
    expect(await exportSettingsAudit({ setting: 'ops.limits' }, 'json')).toBe('downloaded');
    expect(mockDownload).toHaveBeenCalledWith('/settings/audit/export', { setting: 'ops.limits', format: 'json' });
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('runs the shared audit_export job for a large export without a section filter', async () => {
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/settings/audit/export') return { row_count: 200000, max_rows: 100000, async_required: true, section_narrowed: false };
      return { status: 'done', result: { download_path: '/audit-log/exports/11111111-1111-4111-8111-111111111111/download' } };
    });
    mockPost.mockResolvedValue({ id: 'job-1', status: 'queued' });
    expect(await exportSettingsAudit({ from: '2026-12-01T00:00:00Z' }, 'csv')).toBe('async');
    expect(mockPost).toHaveBeenCalledWith('/audit-log/exports', expect.objectContaining({ body: expect.objectContaining({ entity_type: 'setting' }) }));
  });

  it('refuses a large export with a section filter instead of starting a job', async () => {
    mockGet.mockResolvedValue({ row_count: 200000, max_rows: 100000, async_required: true, section_narrowed: true });
    expect(await exportSettingsAudit({ section: 'ops' }, 'csv')).toBe('too_many');
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockDownload).not.toHaveBeenCalled();
  });
});
