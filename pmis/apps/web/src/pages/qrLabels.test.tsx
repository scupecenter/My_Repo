import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QrLabelButton } from '@/components/QrLabelButton';
import { scanTarget } from '@/api/qrLabels';
import { renderApp, signIn } from '@/test/utils';

/** QR labels (99968): hidden while off; scanTarget reads only a /qr/<token> value. */
afterEach(() => cleanup());

describe('qr labels web', () => {
  it('reads a scanned token address and nothing else', () => {
    const token = 'a'.repeat(64);
    expect(scanTarget(`https://example.test/qr/${token}`)).toEqual({ token });
    expect(scanTarget('/sites/123')).toBeNull();
  });

  it('shows no label button while QR labels are off (the default)', async () => {
    await signIn('pm');
    renderApp(<QrLabelButton entityType="site" entityId="00000000-0000-4000-8000-000000000001" code="S1" />);
    // Give the settings read a tick; the button must stay absent.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('qr-label-open')).toBeNull();
  });
});
