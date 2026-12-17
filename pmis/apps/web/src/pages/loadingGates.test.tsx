import { screen } from '@testing-library/react';
import { Outlet, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { Gate } from '@/App';
import { MenuGroup } from './MenuGroup';

/** A blank page while the session or the menu layout loads looked like a hang: the session gate shows the screen skeleton and the menu gate the shared loading skeleton instead. */
describe('loading gates show the skeleton', () => {
  it('the session gate renders the loading skeleton while the session is read', () => {
    renderApp(<Gate />, { route: '/my-work' });
    const sk = screen.getByTestId('gate-loading');
    expect(sk).toHaveAttribute('role', 'status');
    expect(sk).toHaveAttribute('aria-busy', 'true');
  });

  it('the menu group page renders the loading skeleton while the menu layout is read', () => {
    renderApp(
      <Routes><Route element={<Outlet context={{ items: [] }} />}><Route path="/group/:id" element={<MenuGroup />} /></Route></Routes>,
      { route: '/group/unknown-group' },
    );
    expect(screen.getByTestId('state-loading')).toHaveAttribute('aria-busy', 'true');
  });
});
