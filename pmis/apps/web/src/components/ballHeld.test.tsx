import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { BallHeld } from './TaskTiming';

/** B1 (features review): the ball in court of a register record shows how long the current holders have had it. */
const show = (ball: { since?: string | null; held_wd?: number | null } | null) =>
  render(<I18nextProvider i18n={i18n}><BallHeld ball={ball} testid="held" /></I18nextProvider>);

describe('BallHeld', () => {
  it('shows the working days and the date the level opened', () => {
    show({ since: '2026-12-01T08:00:00.000Z', held_wd: 3 });
    const el = screen.getByTestId('held');
    expect(el).toHaveTextContent('3');
    expect(el).toHaveTextContent('2026-12-01');
  });

  it('shows nothing when the server sends no duration', () => {
    show({ since: null, held_wd: null });
    expect(screen.queryByTestId('held')).toBeNull();
  });

  it('shows nothing without a ball in court', () => {
    show(null);
    expect(screen.queryByTestId('held')).toBeNull();
  });
});
