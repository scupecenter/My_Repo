import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';

const resolveMock = vi.fn();
const createMock = vi.fn();
vi.mock('@/api/dashboardShares', () => ({
  useCreateShareLink: () => ({ mutate: createMock, isPending: false }),
  useResolveShareLink: (token: string) => resolveMock(token),
  useRevokeShareLink: () => ({ mutate: vi.fn(), isPending: false }),
  useShareLinks: () => ({ data: [], isLoading: false }),
  useShareLinkSettings: () => ({ data: { public_enabled: true, customer_portal_enabled: true, regulator_portal_enabled: false, allowed_targets: ['dashboard'], max_ttl_days: 30, kill_switch: false, allow_contacts: false, allow_prices: false, passcode_required_sensitive: true, rate_limit_per_min: 60, expiry_warning_days: 3, version: 1, can_edit: false }, isLoading: false }),
  useSaveShareLinkSettings: () => ({ mutate: vi.fn(), isPending: false }),
  useShareLinkKillSwitch: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));
vi.mock('@/pages/Dashboard', () => ({ Dashboard: () => <div data-testid="dashboard-stub" /> }));

import { isShareUuid, shareParamsOf, ShareDashboardButton } from './DashboardShare';
import { SharedDashboard } from '@/pages/SharedDashboard';

describe('shareParamsOf', () => {
  it('keeps only the dashboard query parameters, skipping empties', () => {
    const sp = new URLSearchParams('view=pmo&ref_date=2026-11-27&foo=bar&stream=&exclude_overrides=true');
    expect(shareParamsOf(sp)).toEqual({ view: 'pmo', ref_date: '2026-11-27', exclude_overrides: 'true' });
  });
});

describe('ShareDashboardButton', () => {
  beforeEach(() => { createMock.mockReset(); });

  it('asks for a reason before creating, then shows the link', async () => {
    createMock.mockImplementation((_b: unknown, opts: { onSuccess: (r: { path: string }) => void }) => opts.onSuccess({ path: '/dashboard/shared/abc' }));
    render(<ShareDashboardButton sp={new URLSearchParams('view=pmo')} />);
    fireEvent.click(screen.getByTestId('dash-share-link'));
    const create = screen.getByTestId('dashshare-create');
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByTestId('dashshare-reason'), { target: { value: 'weekly report' } });
    expect(create).not.toBeDisabled();
    fireEvent.click(create);
    await waitFor(() => expect(screen.getByTestId('dashshare-url')).toHaveValue('http://localhost:3000/dashboard/shared/abc'));
    const body = createMock.mock.calls[0][0] as { params: Record<string, string>; reason: string };
    expect(body.params).toEqual({ view: 'pmo' });
    expect(body.reason).toBe('weekly report');
  });

  it('creates a customer portal link bound to one project and party, passcode required', async () => {
    createMock.mockImplementation((_b: unknown, opts: { onSuccess: (r: { path: string }) => void }) => opts.onSuccess({ path: '/api/v1/public/share/xyz' }));
    render(<ShareDashboardButton sp={new URLSearchParams('view=pmo')} />);
    fireEvent.click(screen.getByTestId('dash-share-link'));
    fireEvent.click(screen.getByTestId('dashshare-public'));
    fireEvent.change(screen.getByTestId('dashshare-audience'), { target: { value: 'customer' } });
    fireEvent.change(screen.getByTestId('dashshare-reason'), { target: { value: 'customer portal' } });
    const create = screen.getByTestId('dashshare-create');
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByTestId('dashshare-portal-project'), { target: { value: '11111111-1111-4111-8111-111111111111' } });
    fireEvent.change(screen.getByTestId('dashshare-portal-party'), { target: { value: '22222222-2222-4222-8222-222222222222' } });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByTestId('dashshare-passcode'), { target: { value: 'portal-pass' } });
    expect(create).not.toBeDisabled();
    fireEvent.click(create);
    await waitFor(() => expect(screen.getByTestId('dashshare-url')).toBeInTheDocument());
    const body = createMock.mock.calls[0][0] as Record<string, unknown>;
    expect(body).toMatchObject({
      is_public: true, audience: 'customer',
      project_id: '11111111-1111-4111-8111-111111111111',
      external_party_id: '22222222-2222-4222-8222-222222222222',
      passcode: 'portal-pass', allow_contacts: false, allow_prices: false,
    });
    expect(screen.getByTestId('dashshare-portal-qr')).toBeInTheDocument();
  });
});

describe('portal UUID shape', () => {
  it('accepts only UUID-shaped project/party ids', () => {
    expect(isShareUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isShareUuid('not-a-uuid')).toBe(false);
    expect(isShareUuid('11111111-1111-4111-8111')).toBe(false);
    expect(isShareUuid('')).toBe(false);
  });

  it('a malformed portal project id keeps create disabled', () => {
    render(<ShareDashboardButton sp={new URLSearchParams('view=pmo')} />);
    fireEvent.click(screen.getByTestId('dash-share-link'));
    fireEvent.click(screen.getByTestId('dashshare-public'));
    fireEvent.change(screen.getByTestId('dashshare-audience'), { target: { value: 'customer' } });
    fireEvent.change(screen.getByTestId('dashshare-reason'), { target: { value: 'customer portal' } });
    fireEvent.change(screen.getByTestId('dashshare-portal-project'), { target: { value: 'project-1' } });
    fireEvent.change(screen.getByTestId('dashshare-portal-party'), { target: { value: '22222222-2222-4222-8222-222222222222' } });
    fireEvent.change(screen.getByTestId('dashshare-passcode'), { target: { value: 'portal-pass' } });
    expect(screen.getByTestId('dashshare-create')).toBeDisabled();
    expect(createMock).not.toHaveBeenCalled();
  });
});

describe('SharedDashboard', () => {
  const route = (token: string) => (
    <MemoryRouter initialEntries={[`/dashboard/shared/${token}`]}>
      <Routes><Route path="/dashboard/shared/:token" element={<SharedDashboard />} /></Routes>
    </MemoryRouter>
  );
  beforeEach(() => { resolveMock.mockReset(); });

  it('seeds the shared query and renders the dashboard with a banner', async () => {
    resolveMock.mockReturnValue({ isLoading: false, isError: false, data: { label: 'Weekly', created_by: 'Sara', params: { view: 'pmo', region_id: '3' } } });
    render(route('tok123'));
    expect(screen.getByTestId('shared-banner')).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-stub')).toBeInTheDocument();
  });

  it('a revoked or expired link (410) shows the gone card', () => {
    resolveMock.mockReturnValue({ isLoading: false, isError: true, error: { status: 410 } });
    render(route('tok123'));
    expect(screen.getByTestId('shared-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-stub')).not.toBeInTheDocument();
  });

  it('an unknown token (404) shows the missing card', () => {
    resolveMock.mockReturnValue({ isLoading: false, isError: true, error: { status: 404 } });
    render(route('tok123'));
    expect(screen.getByTestId('shared-unavailable')).toBeInTheDocument();
  });
});
