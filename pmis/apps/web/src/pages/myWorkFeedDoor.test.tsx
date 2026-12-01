import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';

describe('item 13: calendar feed door on My Work', () => {
  it('shows the feed state and links to the profile', async () => {
    await signIn('engineer');
    renderApp(<MyWork />, { route: '/my-work' });
    const door = await screen.findByTestId('my-work-feed-door');
    expect(door).toHaveAttribute('href', '/profile');
    expect(door.textContent).toMatch(/Calendar feed: off/);
  });
});
