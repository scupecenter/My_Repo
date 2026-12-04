import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { TabList } from './TabList';

const strip = (pill = false) => (
  <TabList pill={pill} aria-label="strip">
    <button type="button" role="tab" aria-selected data-testid="a">A</button>
    <button type="button" role="tab" aria-selected={false} data-testid="b">B</button>
    <button type="button" role="tab" aria-selected={false} disabled data-testid="c">C</button>
    <button type="button" role="tab" aria-selected={false} data-testid="d">D</button>
  </TabList>
);

describe('tab strips (FINAL-U4b)', () => {
  it('leaves the arrow keys alone while the setting is off', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(strip());
    screen.getByTestId('a').focus();
    await u.keyboard('{ArrowRight}');
    expect(screen.getByTestId('a')).toHaveFocus();
  });

  it('moves the focus with the arrow keys, Home and End when the setting is on, skipping a disabled tab', async () => {
    await signIn('pm');
    const cur = (await api.get('/settings/ui-features')) as UiFeaturesSetting;
    await api.put('/settings/ui-features', { version: cur.version, body: { sections: { ...cur.sections, tab_list: { arrow_keys: true } }, reason: 'test' } } as never);
    const u = userEvent.setup();
    renderApp(strip(true));
    screen.getByTestId('a').focus();
    await waitFor(async () => { await u.keyboard('{ArrowRight}'); expect(screen.getByTestId('b')).toHaveFocus(); });
    await u.keyboard('{ArrowRight}');
    expect(screen.getByTestId('d')).toHaveFocus();
    await u.keyboard('{ArrowRight}');
    expect(screen.getByTestId('a')).toHaveFocus();
    await u.keyboard('{End}');
    expect(screen.getByTestId('d')).toHaveFocus();
    await u.keyboard('{Home}');
    expect(screen.getByTestId('a')).toHaveFocus();
  });

  it('draws no sliding underline on a pill strip', async () => {
    await signIn('pm');
    renderApp(strip(true));
    expect(screen.queryByTestId('tab-indicator')).toBeNull();
  });
});
