import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from 'i18next';
import { FieldComment } from './FieldComment';

afterEach(async () => { await i18n.changeLanguage('en'); });

describe('FieldComment', () => {
  it('speaks English and Arabic', async () => {
    const { unmount } = render(<FieldComment onQueue={async () => true} />);
    expect(screen.getByTestId('field-comment-open')).toHaveAttribute('aria-label', 'Comment');
    unmount();
    await i18n.changeLanguage('ar');
    render(<FieldComment onQueue={async () => true} />);
    expect(screen.getByTestId('field-comment-open')).toHaveAttribute('aria-label', 'تعليق');
  });

  it('opens, will not send an empty text, queues the trimmed text and closes', async () => {
    const onQueue = vi.fn(async () => true);
    render(<FieldComment onQueue={onQueue} />);
    const u = userEvent.setup();
    expect(screen.queryByTestId('field-comment-box')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('field-comment-open'));
    expect(screen.getByTestId('field-comment-send')).toBeDisabled();
    await u.type(screen.getByTestId('field-comment-text'), '  Rebar delivered  ');
    await u.click(screen.getByTestId('field-comment-send'));
    expect(onQueue).toHaveBeenCalledWith('Rebar delivered');
    expect(screen.queryByTestId('field-comment-box')).not.toBeInTheDocument();
  });

  it('keeps the text when the queue refuses it', async () => {
    const onQueue = vi.fn(async () => false);
    render(<FieldComment onQueue={onQueue} />);
    const u = userEvent.setup();
    await u.click(screen.getByTestId('field-comment-open'));
    await u.type(screen.getByTestId('field-comment-text'), 'Keep me');
    await u.click(screen.getByTestId('field-comment-send'));
    expect(screen.getByTestId('field-comment-text')).toHaveValue('Keep me');
  });
});
