import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { Shell } from './Shell';

const Routed = () => <Routes><Route element={<Shell />}><Route path="/my-work" element={<p>mw</p>} /><Route path="/field" element={<p>fld</p>} /></Route></Routes>;

describe('UX-5 phone tab bar in the shell', () => {
  beforeEach(() => document.documentElement.removeAttribute('data-tabbar'));
  it('off by default: no bar', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/my-work', locale: 'en' });
    await screen.findByTestId('main-content');
    expect(screen.queryByTestId('tabbar')).toBeNull();
  });
  it('on: the bar shows and toasts sit above it; on the Field page the shell bar steps aside', async () => {
    await signIn('pm');
    await api.put<UiFeaturesSetting>('/settings/ui-features', { version: 0, body: { sections: { field_first: { tab_bar: true, pull_refresh: false, one_hand: false } }, reason: 'Phone layout' } });
    const a = renderApp(<Routed />, { route: '/my-work', locale: 'en' });
    expect(await screen.findByTestId('tabbar')).toBeInTheDocument();
    expect(document.documentElement.hasAttribute('data-tabbar')).toBe(true);
    a.unmount();
    renderApp(<Routed />, { route: '/field', locale: 'en' });
    await screen.findByTestId('main-content');
    expect(screen.queryByTestId('tabbar')).toBeNull();
    expect(document.documentElement.hasAttribute('data-tabbar')).toBe(false);
  });
});
