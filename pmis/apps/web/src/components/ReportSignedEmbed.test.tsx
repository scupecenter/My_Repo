import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';

const revokeMock = vi.fn();
const setPasswordMock = vi.fn();
const setLimitMock = vi.fn();
const createMock = vi.fn();
const embeds = [
  { id: 'e1', report_key: 'r1', label: 'Monthly progress', as_of: '2026-12-12T00:00:00Z', row_count: 2, expires_at: null, revoked_at: null, max_views: 5, open_count: 3, last_opened_at: null, has_password: true, locked_until: null, created_at: '2026-12-12T00:00:00Z' },
  { id: 'e2', report_key: 'r2', label: '', as_of: '2026-12-12T00:00:00Z', row_count: 0, expires_at: null, revoked_at: null, max_views: null, open_count: 7, last_opened_at: null, has_password: false, locked_until: null, created_at: '2026-12-12T00:00:00Z' },
];
vi.mock('@/api/reportSignedEmbed', () => ({
  embedUrl: (token: string) => `/public/reports/${token}`,
  useSignedEmbeds: () => ({ data: embeds }),
  useCreateSignedEmbed: () => ({ mutate: createMock, isPending: false }),
  useSetEmbedPassword: () => ({ mutate: setPasswordMock, isPending: false }),
  useRemoveEmbedPassword: () => ({ mutate: vi.fn(), isPending: false }),
  useSetEmbedLimit: () => ({ mutate: setLimitMock, isPending: false }),
  useRevokeSignedEmbed: () => ({ mutate: revokeMock, isPending: false }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

import { CreatedEmbedLink, SignedEmbeds, openCountText, passwordHint } from './ReportSignedEmbed';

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
  beforeEach(() => { revokeMock.mockReset(); setPasswordMock.mockReset(); setLimitMock.mockReset(); });

  it('shows the live counter and the password flag per embed', () => {
    render(<SignedEmbeds />);
    expect(screen.getByTestId('embed-opens-e1')).toHaveTextContent('3 of 5 opens');
    expect(screen.getByTestId('embed-opens-e2')).toHaveTextContent('7 opens (no limit)');
    expect(screen.getByTestId('embed-password-e1')).toHaveTextContent('Password set');
    expect(screen.getByTestId('embed-password-e2')).toHaveTextContent('No password');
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
    expect(screen.getByTestId('embed-created-link')).toHaveValue(expect.stringContaining('/public/reports/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
    fireEvent.click(screen.getByTestId('embed-created-copy'));
    await waitFor(() => expect(screen.getByTestId('embed-created-copy')).toHaveTextContent('Copied'));
  });
});
