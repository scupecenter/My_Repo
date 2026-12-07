import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { DuplicateNumberNote } from './DuplicateNumberNote';

describe('B2 duplicate PR / PO number note', () => {
  it('shows a soft note when another record holds the typed number (case and spaces ignored)', async () => {
    await signIn('pm');
    renderApp(<DuplicateNumberNote registerKey="procurement" field="pr_no" value=" Pr-2026-014 " />);
    const note = await screen.findByTestId('reg-duplicate-pr_no', undefined, { timeout: 3000 });
    expect(note).toHaveTextContent('Another record of this register already has this number (1). You can still save.');
  });
  it('shows nothing for a new number', async () => {
    await signIn('pm');
    renderApp(<DuplicateNumberNote registerKey="procurement" field="po_wo_no" value="PO-NEVER-USED-999" />);
    await new Promise((r) => setTimeout(r, 900));
    expect(screen.queryByTestId('reg-duplicate-po_wo_no')).toBeNull();
  });
});
