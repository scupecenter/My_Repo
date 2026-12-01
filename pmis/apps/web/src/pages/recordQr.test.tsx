import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordQrButton, appLink } from '@/components/RecordQr';
import { QR_LABELS_SEED } from '@/api/qrLabels';
import { renderApp, signIn } from '@/test/utils';

/** WH-4: the QR label of a record or an item: one button, a printable sheet per label, the address is the ordinary page. */
afterEach(() => cleanup());

describe('record QR label', () => {
  it('is off by default', () => {
    expect(QR_LABELS_SEED).toEqual({ registers: [], warehouse: false });
  });

  it('opens one sheet per label with the code and the address, and prints', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<RecordQrButton testid="t-qr" title="Labels" labels={[
      { url: appLink('/warehouse?tab=items&q=ANT-900'), code: 'ANT-900', lines: ['Antenna', 'pcs'] },
      { url: appLink('/warehouse?tab=items&q=PWR-001'), code: 'PWR-001', lines: ['Power', 'pcs'] },
    ]} />);
    const btn = await screen.findByTestId('t-qr-open');
    expect(btn).toHaveAttribute('aria-label');
    await u.click(btn);
    const sheets = await screen.findAllByTestId('t-qr-sheet');
    expect(sheets).toHaveLength(2);
    expect(within(sheets[0]!).getByText('ANT-900')).toBeInTheDocument();
    expect(within(sheets[0]!).getByText(/\/warehouse\?tab=items&q=ANT-900$/)).toBeInTheDocument();
    await u.click(screen.getByTestId('t-qr-print'));
    expect(print).toHaveBeenCalledTimes(1);
  });
});
