import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { setExtra } from '@/lib/uiExtras';
import { HealthChip } from './HealthChip';

const RED = '00000000-0000-4000-8000-0000000000a1';
const GREEN = '00000000-0000-4000-8000-0000000000a3';

describe('Health score chip (R2-15)', () => {
  afterEach(() => setExtra('health_chip', false));

  it('shows the score and colour of the site, with the factors in its hover text', async () => {
    await signIn('pm');
    setExtra('health_chip', true);
    renderApp(<><HealthChip siteId={RED} /><HealthChip siteId={GREEN} /></>);
    await waitFor(() => expect(screen.getAllByTestId('health-chip')).toHaveLength(2), { timeout: 8000 });
    const chips = screen.getAllByTestId('health-chip');
    expect(chips.map((c) => c.getAttribute('data-band'))).toEqual(['red', 'green']);
    expect(chips[0]).toHaveTextContent('58');
    expect(chips[0].getAttribute('title')).toContain('Tasks');
    expect(chips[0]).toHaveAttribute('aria-label', 'Site health score 58.4, Red');
  });

  it('shows nothing when the site is unknown or the personal switch is off', async () => {
    await signIn('pm');
    const { unmount } = renderApp(<HealthChip siteId="00000000-0000-4000-8000-00000000ffff" />);
    await waitFor(() => expect(screen.queryByTestId('health-chip')).toBeNull());
    unmount();
    setExtra('health_chip', false);
    renderApp(<HealthChip siteId={RED} />);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByTestId('health-chip')).toBeNull();
  });
});
