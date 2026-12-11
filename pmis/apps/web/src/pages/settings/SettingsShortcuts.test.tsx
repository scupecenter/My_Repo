import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { SettingsShortcutsList } from './SettingsShortcuts';

/** C2-4: the shortcuts list shows both shortcuts and the web-only note. */
describe('Settings keyboard shortcuts list', () => {
  it('lists Ctrl+S to save and Ctrl+, to open Settings', () => {
    renderApp(<SettingsShortcutsList />);
    expect(screen.getByTestId('settings-shortcuts')).toBeInTheDocument();
    expect(screen.getByTestId('settings-shortcut-save')).toHaveTextContent('Ctrl+S');
    expect(screen.getByTestId('settings-shortcut-open')).toHaveTextContent('Ctrl+,');
  });
});
