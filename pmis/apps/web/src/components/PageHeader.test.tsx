import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageHeader } from '@/components/PageHeader';
import { renderApp, signIn } from '@/test/utils';

describe('PageHeader', () => {
  it('renders a string title in the h1 with its test id', () => {
    render(<PageHeader title="Sites" titleTestid="page-title" />);
    const h1 = screen.getByTestId('page-title');
    expect(h1.tagName).toBe('H1');
    expect(h1.textContent).toBe('Sites');
  });

  it('accepts a node title (chip next to the name)', () => {
    render(<PageHeader title={<>Site <em>locked</em></>} titleTestid="page-title" />);
    expect(screen.getByTestId('page-title').textContent).toBe('Site locked');
  });

  it('puts the page actions in the title row before the settings gear', async () => {
    await signIn('pm');
    renderApp(<PageHeader title="Users" settings="users" actions={<button data-testid="own-action">Assign</button>} />, { route: '/users' });
    const gear = await screen.findByTestId('screen-settings-link');
    const action = screen.getByTestId('own-action');
    expect(action.parentElement).toBe(gear.parentElement);
    expect(action.compareDocumentPosition(gear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders no action row when neither settings nor actions are given', () => {
    render(<PageHeader title="Plain" testid="ph" />);
    expect(screen.getByTestId('ph').querySelector('.ms-auto')).toBeNull();
  });
});
