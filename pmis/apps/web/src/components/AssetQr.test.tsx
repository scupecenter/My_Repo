import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { AssetQrButton, assetLabelLinks } from './AssetQr';

afterEach(() => vi.restoreAllMocks());

describe('Asset QR labels', () => {
  it('builds ordinary page addresses, with the code encoded', () => {
    expect(assetLabelLinks.item('A B/1', 'https://h')).toBe('https://h/warehouse?tab=items&q=A%20B%2F1');
    expect(assetLabelLinks.serial('SN 1', 'https://h')).toBe('https://h/warehouse/scan/SN%201');
    expect(assetLabelLinks.record('tools_equipment', 'abc', 'https://h')).toBe('https://h/registers/tools_equipment/records/abc');
  });
  it('opens the label, copies the address and prints', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    render(<AssetQrButton testId="q" label={{ code: 'EQ-1', name: 'Drill', url: 'https://h/x' }} />);
    fireEvent.click(screen.getByTestId('q-open'));
    expect(await screen.findByTestId('asset-qr-code')).toHaveTextContent('EQ-1');
    fireEvent.click(screen.getByTestId('asset-qr-copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://h/x'));
    fireEvent.click(screen.getByTestId('asset-qr-print'));
    expect(print).toHaveBeenCalled();
  });
  it('says so when the address cannot be copied', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('no')) }, configurable: true });
    render(<AssetQrButton label={{ code: 'EQ-2', name: 'Saw', url: 'https://h/y' }} />);
    fireEvent.click(screen.getByTestId('asset-qr-open'));
    fireEvent.click(await screen.findByTestId('asset-qr-copy'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
