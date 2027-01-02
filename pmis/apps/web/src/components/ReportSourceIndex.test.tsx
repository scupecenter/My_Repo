import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';

const refreshMock = vi.fn();
const grantMock = vi.fn();
vi.mock('@/api/reportSourceIndex', () => ({
  useSourceIndex: () => ({
    data: {
      settings: { stale_days: 30 },
      sources: [
        { source_key: 'src_sites', register_key: 'sites', row_count: 120, last_updated_at: new Date(Date.now() - 40 * 86400000).toISOString(), stale: true, quality_status: 'warning', quality_measured_at: null },
        { source_key: 'src_tasks', register_key: 'tasks', row_count: null, last_updated_at: null, stale: false, quality_status: 'ok', quality_measured_at: null },
      ],
    },
  }),
  useRefreshSource: () => ({ mutate: refreshMock, isPending: false }),
  useCertification: () => ({ data: { status: 'requested', certified: false, log: [] } }),
  useRequestCertification: () => ({ mutate: vi.fn(), isPending: false }),
  useGrantCertification: () => ({ mutate: grantMock, isPending: false }),
  useRevokeCertification: () => ({ mutate: vi.fn(), isPending: false }),
  useLineage: () => ({ data: { report_key: 'r1', snapshot: true, nodes: [{ id: 'source:src_sites', kind: 'source', label: 'sites', source_key: 'src_sites' }], edges: [] } }),
  useGovernanceSettings: () => ({ data: { version: 1, can_edit: false } }),
  useSaveGovernanceSettings: () => ({ mutate: vi.fn(), isPending: false }),
  useReportVersions: () => ({ data: { approved_version: 2, published_version: 2, certified_version: null, certification_stale: false, items: [], log: [] } }),
  useCreateReportVersion: () => ({ mutate: vi.fn(), isPending: false }),
  useSubmitReportVersion: () => ({ mutate: vi.fn(), isPending: false }),
  useDecideReportVersion: () => ({ mutate: vi.fn(), isPending: false }),
  useRollbackReportVersion: () => ({ mutate: vi.fn(), isPending: false }),
  useQualityMonitor: () => ({ data: { sources: [] } }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

import { CertificationPanel, LineageGraph, SourceIndex, isStale, qualityLabel } from './ReportSourceIndex';

describe('qualityLabel / isStale', () => {
  it('labels quality and flags a source older than the stale threshold', () => {
    expect(qualityLabel('critical')).toBe('Critical');
    expect(qualityLabel('ok')).toBe('Healthy');
    expect(isStale({ source_key: 'src_sites', register_key: 'sites', row_count: 1, last_updated_at: new Date(Date.now() - 40 * 86400000).toISOString(), stale: false, quality_status: 'ok', quality_measured_at: null }, 30)).toBe(true);
    expect(isStale({ source_key: 'src_sites', register_key: 'sites', row_count: 1, last_updated_at: new Date().toISOString(), stale: false, quality_status: 'ok', quality_measured_at: null }, 30)).toBe(false);
  });
});

describe('SourceIndex', () => {
  beforeEach(() => { refreshMock.mockReset(); grantMock.mockReset(); });

  it('shows row counts, the stale tag and quality, and refreshes a source', () => {
    render(<SourceIndex />);
    expect(screen.getByTestId('source-rows-src_sites')).toHaveTextContent('≈ 120 rows');
    expect(screen.getByTestId('source-updated-src_sites')).toHaveTextContent('Stale');
    expect(screen.getByTestId('source-quality-src_sites')).toHaveTextContent('Warning');
    expect(screen.getByTestId('source-rows-src_tasks')).toHaveTextContent('Row count unavailable');
    fireEvent.click(screen.getByTestId('source-refresh-src_sites'));
    expect(refreshMock).toHaveBeenCalledWith('src_sites', expect.anything());
  });

  it('grants certification only with a reason', async () => {
    render(<CertificationPanel reportKey="r1" />);
    expect(screen.getByTestId('cert-status')).toHaveTextContent('requested');
    fireEvent.click(screen.getByTestId('cert-grant'));
    expect(grantMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('cert-reason'), { target: { value: 'reviewed, approved' } });
    fireEvent.click(screen.getByTestId('cert-grant'));
    await waitFor(() => expect(grantMock).toHaveBeenCalledTimes(1));
    expect((grantMock.mock.calls[0][0] as { reason: string }).reason).toBe('reviewed, approved');
  });

  it('renders the governance panel when a definition is given', () => {
    render(<CertificationPanel reportKey="r1" definition={{ columns: [] }} />);
    expect(screen.getByTestId('report-governance')).toBeTruthy();
    expect(screen.getByTestId('gov-approved')).toHaveTextContent('2');
  });

  it('renders the lineage nodes', () => {
    render(<LineageGraph reportKey="r1" />);
    expect(screen.getByTestId('lineage-node-source:src_sites')).toHaveTextContent('sites');
  });
});
