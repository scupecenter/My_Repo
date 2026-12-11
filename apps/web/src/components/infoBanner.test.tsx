import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { InfoBanner } from './InfoBanner';

describe('InfoBanner', () => {
  it('error uses role alert, others a status; tone is data-tone; close is remembered', async () => {
    const { unmount } = render(<InfoBanner tone="error" title="Bad" />);
    expect(screen.getByRole('alert')).toHaveAttribute('data-tone', 'error');
    unmount();
    const r = render(<InfoBanner tone="notice" closeId="t1">Heads up</InfoBanner>);
    expect(screen.getByRole('status')).toHaveTextContent('Heads up');
    await userEvent.click(screen.getByTestId('info-banner-close'));
    expect(screen.queryByTestId('info-banner')).toBeNull();
    r.unmount();
    render(<InfoBanner tone="notice" closeId="t1">Heads up</InfoBanner>);
    expect(screen.queryByTestId('info-banner')).toBeNull();
  });
  it('renders nothing without content', () => {
    render(<InfoBanner />);
    expect(screen.queryByTestId('info-banner')).toBeNull();
  });
});
