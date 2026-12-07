import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { ScanButton } from './ScanButton';

const wrap = (ui: React.ReactElement) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
afterEach(() => { delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector; vi.restoreAllMocks(); });

describe('ScanButton', () => {
  it('has a hint and an accessible name, and says so when the browser cannot read barcodes', async () => {
    await i18n.changeLanguage('en');
    wrap(<ScanButton onScan={() => undefined} />);
    const b = screen.getByTestId('scan');
    expect(b).toHaveAttribute('aria-label', 'Scan');
    await userEvent.click(b);
    expect(await screen.findByTestId('scan-msg')).toHaveTextContent(/cannot read barcodes/);
    await userEvent.click(screen.getByTestId('scan-close'));
    expect(screen.queryByTestId('scan-dialog')).not.toBeInTheDocument();
  });
  it('hands the first code read from the camera to the field and closes', async () => {
    await i18n.changeLanguage('en');
    const stop = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } });
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class { detect() { return Promise.resolve([{ rawValue: ' SN-0042 ' }]); } };
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const got: string[] = [];
    wrap(<ScanButton onScan={(v) => got.push(v)} />);
    await userEvent.click(screen.getByTestId('scan'));
    await waitFor(() => expect(got).toEqual(['SN-0042']));
    await waitFor(() => expect(screen.queryByTestId('scan-dialog')).not.toBeInTheDocument());
    expect(stop).toHaveBeenCalled();
  });
  it('says so when the camera is refused', async () => {
    await i18n.changeLanguage('en');
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(new Error('denied')) } });
    (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class { detect() { return Promise.resolve([]); } };
    wrap(<ScanButton onScan={() => undefined} />);
    await userEvent.click(screen.getByTestId('scan'));
    expect(await screen.findByTestId('scan-msg')).toHaveTextContent(/camera is not available/);
  });
});
