import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALERTS_DIGEST_SEED } from '@/api/alertsDigest';
import { renderApp, signIn } from '@/test/utils';
import { DigestTab } from './settings/DigestTab';

/** R11 Alerts digest (migration 1576): off by default; the parts open when it is switched on. */
describe('Digest tab', () => {
  it('is off by default', () => {
    expect(ALERTS_DIGEST_SEED.enabled).toBe(false);
    expect(ALERTS_DIGEST_SEED.manager).toBe(false);
  });

  it('shows the switch off, turning it on opens the parts and the save', async () => {
    await signIn('pm');
    renderApp(<DigestTab />);
    expect(await screen.findByTestId('page-alerts-digest')).toBeInTheDocument();
    expect(screen.getByTestId('dg-enabled')).not.toBeChecked();
    expect(screen.getByTestId('dg-sla')).toBeDisabled();
    expect(screen.getByTestId('dg-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('dg-enabled'));
    expect(screen.getByTestId('dg-sla')).toBeEnabled();
    expect(screen.getByTestId('dg-manager')).not.toBeChecked();
    expect(screen.getByTestId('dg-save')).toBeEnabled();
  });
});
