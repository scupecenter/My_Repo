import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { MfaBanner } from './MfaBanner';

const show = (p: Partial<Parameters<typeof MfaBanner>[0]> = {}) => render(<MemoryRouter><MfaBanner userId="u1" admin twoFactorOn={false} {...p} /></MemoryRouter>);

describe('MfaBanner', () => {
  beforeEach(() => localStorage.clear());
  it('shows for an admin with two-factor off, linking to the profile', () => {
    show();
    expect(screen.getByTestId('mfa-banner')).toBeInTheDocument();
    expect(screen.getByTestId('mfa-banner-enable')).toHaveAttribute('href', '/profile');
  });
  it('is hidden when two-factor is on, unknown, or the user is not an admin', () => {
    show({ twoFactorOn: true }); show({ twoFactorOn: undefined }); show({ admin: false }); show({ userId: undefined });
    expect(screen.queryByTestId('mfa-banner')).toBeNull();
  });
  it('can be dismissed and stays dismissed for that user only', () => {
    const a = show();
    fireEvent.click(screen.getByTestId('mfa-banner-dismiss'));
    expect(screen.queryByTestId('mfa-banner')).toBeNull();
    a.unmount();
    show();
    expect(screen.queryByTestId('mfa-banner')).toBeNull();
    show({ userId: 'u2' });
    expect(screen.getByTestId('mfa-banner')).toBeInTheDocument();
  });
});
