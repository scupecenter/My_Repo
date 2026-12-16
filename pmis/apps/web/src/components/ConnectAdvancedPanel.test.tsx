import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { ConnectAdvancedPanel } from './ConnectAdvancedPanel';

// PLATREV-20261213-12/13/15/16/18/19: off by default renders nothing; when the
// master switch is on, each tab drives its guarded door.
const state = { enabled: false };
const reports = vi.fn(async () => ({ items: [{ id: 'r1', category: 'spam', status: 'open' }] }));
vi.mock('@/api/msg', () => ({
  useConnectAdvancedFeatures: () => ({ data: { enabled: state.enabled } }),
  useConnectModeration: () => ({
    reports, repeatOffenders: vi.fn(async () => ({ items: [] })),
    resolve: vi.fn(async () => ({})), appeal: vi.fn(async () => ({})),
  }),
  connectEdiscovery: { search: vi.fn(async () => ({})), export: vi.fn(async () => ({})), dlpScan: vi.fn(async () => ({})) },
  connectProjectChannels: { ensure: vi.fn(async () => ({})), lifecycle: vi.fn(async () => ({})) },
  connectContext: { open: vi.fn(async () => ({})), threads: vi.fn(async () => ({})), attach: vi.fn(), list: vi.fn() },
  connectAnalytics: { overview: vi.fn(async () => ({})), thread: vi.fn(async () => ({})) },
  connectEditHistory: { of: vi.fn(async () => ({})), sweep: vi.fn(async () => ({})) },
}));

describe('ConnectAdvancedPanel (PLATREV 12/13/15/16/18/19)', () => {
  it('renders nothing while the master switch is off', () => {
    state.enabled = false;
    const { container } = render(<ConnectAdvancedPanel />);
    expect(container.querySelector('[data-testid="connect-advanced-panel"]')).toBeNull();
  });

  it('shows all six tabs and loads the moderation queue', async () => {
    state.enabled = true;
    render(<ConnectAdvancedPanel />);
    for (const k of ['moderation', 'ediscovery', 'channels', 'context', 'analytics', 'history'])
      expect(screen.getByTestId(`connect-advanced-tab-${k}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId('connect-advanced-queue'));
    expect(await screen.findByTestId('connect-advanced-report-r1')).toBeTruthy();
    expect(reports).toHaveBeenCalledWith('open');
  });
});
