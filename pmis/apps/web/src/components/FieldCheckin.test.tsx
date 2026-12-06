import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { FieldCheckin } from './FieldCheckin';

const site = { lat: 32.8872, lon: 13.1913 };
afterEach(() => { vi.unstubAllGlobals(); });

describe('GAP2-11 field check-in panel', () => {
  it('queues verified check-in, sign-off and completion payloads', async () => {
    const u = userEvent.setup();
    const onQueue = vi.fn();
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: {
        getCurrentPosition: (ok: (p: unknown) => void) => ok({
          coords: { latitude: site.lat, longitude: site.lon, accuracy: 10 },
          timestamp: Date.now(),
        }),
      },
    });
    render(<FieldCheckin siteId="s1" site={site} crewSeed="Crew One" onQueue={onQueue} />);
    await u.click(screen.getByTestId('field-ci-locate'));
    await u.click(screen.getByTestId('field-ci-checkin-btn'));
    expect(onQueue).toHaveBeenCalledWith('crew_checkin', expect.objectContaining({ kind: 'crew_checkin', site_id: 's1' }), expect.any(String));

    await u.type(screen.getByTestId('field-ci-cust-name'), 'Sara Ali');
    await u.type(screen.getByTestId('field-ci-cust-company'), 'Customer Co');
    await u.type(screen.getByTestId('field-ci-cust-role'), 'Site manager');
    await u.type(screen.getByTestId('field-ci-summary'), 'Work inspected');
    await u.type(screen.getByTestId('field-ci-typed'), 'Sara Ali');
    await u.click(screen.getByTestId('field-ci-consent'));
    await u.click(screen.getByTestId('field-ci-signoff-btn'));
    expect(onQueue).toHaveBeenCalledWith('customer_signoff', expect.objectContaining({ kind: 'customer_signoff' }), expect.any(String));

    await u.click(screen.getByTestId('field-ci-complete-btn'));
    expect(onQueue).toHaveBeenCalledWith('field_completion', expect.objectContaining({ kind: 'field_completion' }), expect.any(String));
  });

  it('blocks completion before both gates pass', async () => {
    const u = userEvent.setup();
    const onQueue = vi.fn();
    render(<FieldCheckin siteId="s1" site={site} crewSeed="Crew One" onQueue={onQueue} />);
    await u.click(screen.getByTestId('field-ci-complete-btn'));
    expect(onQueue).not.toHaveBeenCalled();
    expect(screen.getByTestId('field-ci-errors')).toBeInTheDocument();
  });
});
