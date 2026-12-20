import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';

const revokeMock = vi.fn();
const setPasswordMock = vi.fn();
const setLimitMock = vi.fn();
const createMock = vi.fn();
const embeds = [
  { id: 'e1', report_view_id: 'v1', report_name: 'Monthly', label: 'Monthly progress', expires_at: null, revoked_at: null, max_views: 5, view_count: 3, last_opened_at: null, has_password: true, created_at: '2026-12-12T00:00:00Z' },
  { id: 'e2', report_view_id: 'v2', label: '', expires_at: null, revoked_at: null, max_views: null, view_count: 7, last_opened_at: null, has_password: false, created_at: '2026-12-12T00:00:00Z' },
];
let queryState: { data?: typeof embeds; isLoading: boolean; isError: boolean } = { data: embeds, isLoading: false, isError: false };
const refetchMock = vi.fn();
vi.mock('@/api/reportSignedEmbed', () => ({
  embedUrl: (token: string) => `/embed/reports/${token}`,
  useSignedEmbeds: () => ({ ...queryState, refetch: refetchMock }),
  useCreateSignedEmbed: () => ({ mutate: createMock, isPending: false }),
  useSetEmbedPassword: () => ({ mutate: setPasswordMock, isPending: false }),
  useRemoveEmbedPassword: () => ({ mutate: vi.fn(), isPending: false }),
  useSetEmbedLimit: () => ({ mutate: setLimitMock, isPending: false }),
  useRevokeSignedEmbed: () => ({ mutate: revokeMock, isPending: false }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

import { CreateSignedEmbed, CreatedEmbedLink, SignedEmbeds, openCountText, passwordHint } from './ReportSignedEmbed';

describe('openCountText', () => {
  it('reads "3 of 5 opens", or "7 opens (no limit)" without a limit', () => {
    expect(openCountText(3, 5)).toBe('3 of 5 opens');
    expect(openCountText(7, null)).toBe('7 opens (no limit)');
  });
});

describe('passwordHint', () => {
  it('names what is missing', () => {
    expect(passwordHint('short', 8)).toContain('at least 8 characters');
    expect(passwordHint('correct-horse-1', 8)).toBe('Strong enough.');
  });
});

describe('SignedEmbeds', () => {
  beforeEach(() => { revokeMock.mockReset(); setPasswordMock.mockReset(); setLimitMock.mockReset(); refetchMock.mockReset(); queryState = { data: embeds, isLoading: false, isError: false }; });

  it('shows the live counter and the password flag per embed', () => {
    render(<SignedEmbeds />);
    expect(screen.getByTestId('embed-opens-e1')).toHaveTextContent('3 of 5 opens');
    expect(screen.getByTestId('embed-opens-e2')).toHaveTextContent('7 opens (no limit)');
    expect(screen.getByTestId('embed-password-e1')).toHaveTextContent('Password set');
    expect(screen.getByTestId('embed-password-e2')).toHaveTextContent('No password');
  });

  it('shows loading, error with retry, and empty as three distinct states (TEST2-20261218-19)', () => {
    queryState = { data: undefined, isLoading: true, isError: false };
    const { rerender } = render(<SignedEmbeds />);
    expect(screen.getByTestId('embed-loading')).toBeTruthy();
    expect(screen.queryByTestId('embed-empty')).toBeNull();
    queryState = { data: undefined, isLoading: false, isError: true };
    rerender(<SignedEmbeds />);
    expect(screen.getByTestId('embed-error')).toBeTruthy();
    fireEvent.click(screen.getByTestId('embed-retry'));
    expect(refetchMock).toHaveBeenCalledTimes(1);
    queryState = { data: [], isLoading: false, isError: false };
    rerender(<SignedEmbeds />);
    expect(screen.getByTestId('embed-empty')).toBeTruthy();
  });

  it('sets a password and a limit, and revokes, each with a reason', async () => {
    render(<SignedEmbeds />);
    fireEvent.change(screen.getByTestId('embed-password-input-e1'), { target: { value: 'correct-horse-1' } });
    fireEvent.change(screen.getByTestId('embed-reason-e1'), { target: { value: 'C1-17 test reason.' } });
    fireEvent.click(screen.getByTestId('embed-password-save-e1'));
    await waitFor(() => expect(setPasswordMock).toHaveBeenCalledTimes(1));
    expect((setPasswordMock.mock.calls[0][0] as { password: string }).password).toBe('correct-horse-1');
    fireEvent.change(screen.getByTestId('embed-limit-e1'), { target: { value: '10' } });
    fireEvent.click(screen.getByTestId('embed-limit-save-e1'));
    await waitFor(() => expect(setLimitMock).toHaveBeenCalledTimes(1));
    expect((setLimitMock.mock.calls[0][0] as { max_views: number }).max_views).toBe(10);
    fireEvent.click(screen.getByTestId('embed-revoke-e1'));
    await waitFor(() => expect(revokeMock).toHaveBeenCalledTimes(1));
    expect((revokeMock.mock.calls[0][0] as { reason: string }).reason).toBe('C1-17 test reason.');
  });
});

describe('CreatedEmbedLink', () => {
  it('shows the link once with a copy button', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    render(<CreatedEmbedLink token="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" />);
    expect((screen.getByTestId('embed-created-link') as HTMLInputElement).value).toContain('/embed/reports/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    fireEvent.click(screen.getByTestId('embed-created-copy'));
    await waitFor(() => expect(screen.getByTestId('embed-created-copy')).toHaveTextContent('Copied'));
  });
});

describe('CreateSignedEmbed', () => {
  it('creates a signed embed for the report view with a reason', async () => {
    createMock.mockReset();
    render(<CreateSignedEmbed reportViewId="v1" />);
    fireEvent.change(screen.getByTestId('embed-create-reason'), { target: { value: 'C1-17 create reason.' } });
    fireEvent.click(screen.getByTestId('embed-create-submit'));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0][0]).toMatchObject({ report_view_id: 'v1', reason: 'C1-17 create reason.' });
  });
});
