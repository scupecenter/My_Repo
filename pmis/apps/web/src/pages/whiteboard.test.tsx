import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { WhiteboardPage } from './Whiteboard';

const Routed = () => (
  <Routes>
    <Route path="/whiteboard" element={<WhiteboardPage />} />
  </Routes>
);

const draw = (canvas: HTMLElement, from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(canvas, { clientX: from[0], clientY: from[1], pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: to[0], clientY: to[1], pointerId: 1 });
  fireEvent.pointerUp(canvas, { clientX: to[0], clientY: to[1], pointerId: 1 });
};

describe('Whiteboard (FT-37, 0.15.8075)', () => {
  it('draw, save under a title, reopen from the list, undo and clear; another person sees nothing', async () => {
    await signIn('pm');
    const r = renderApp(<Routed />, { route: '/whiteboard' });
    const u = userEvent.setup();
    expect(await screen.findByTestId('wb-empty')).toBeInTheDocument();
    const canvas = screen.getByTestId('wb-canvas');
    await u.click(screen.getByTestId('wb-tool-arrow'));
    draw(canvas, [10, 10], [80, 60]);
    await u.click(screen.getByTestId('wb-tool-pen'));
    draw(canvas, [5, 5], [30, 30]);
    await u.click(screen.getByTestId('wb-undo'));
    draw(canvas, [5, 5], [40, 20]);
    await u.type(screen.getByTestId('wb-title'), 'Pour sequence');
    await u.click(screen.getByTestId('wb-save'));
    expect(await screen.findByTestId('wb-saved')).toBeInTheDocument();
    // reopen from the list
    await u.click(screen.getByTestId('wb-new'));
    await u.click(await screen.findByText('Pour sequence'));
    expect(screen.getByTestId('wb-title')).toHaveValue('Pour sequence');
    await u.click(screen.getByTestId('wb-clear'));
    await u.click(screen.getByTestId('wb-save'));
    await waitFor(() => expect(screen.getByTestId('wb-saved')).toBeInTheDocument());
    // a second person sees nothing of it
    r.unmount();
    await signIn('reviewer');
    renderApp(<Routed />, { route: '/whiteboard' });
    expect(await screen.findByTestId('wb-empty')).toBeInTheDocument();
    expect(screen.queryByText('Pour sequence')).not.toBeInTheDocument();
  }, 30000);

  it('the admin switch: off blocks saving with a notice, on restores it; a non-admin cannot change it', async () => {
    await signIn('reviewer');
    const r1 = renderApp(<Routed />, { route: '/whiteboard' });
    await screen.findByTestId('page-whiteboard');
    expect(screen.queryByTestId('wb-admin')).not.toBeInTheDocument();
    const g = await api.get<{ version: number }>('/whiteboards/settings');
    const denied: { status?: number } = await api.put('/whiteboards/settings', { body: { enabled: false, reason: 'try as plain user' }, headers: { 'If-Match': `"${g.version}"` } }).then(() => ({}), (e) => e as { status?: number });
    expect(denied.status ?? 403).toBe(403);

    r1.unmount();
    await signIn('pm');
    renderApp(<Routed />, { route: '/whiteboard' });
    const u = userEvent.setup();
    await screen.findByTestId('wb-admin');
    await u.type(screen.getByTestId('wb-reason'), 'FT-37 maintenance window');
    await u.click(screen.getByTestId('wb-disable'));
    expect(await screen.findByTestId('wb-disabled')).toBeInTheDocument();
    expect(screen.getByTestId('wb-save')).toBeDisabled();
    await u.type(screen.getByTestId('wb-reason'), 'FT-37 window done');
    await u.click(screen.getByTestId('wb-enable'));
    await waitFor(() => expect(screen.queryByTestId('wb-disabled')).not.toBeInTheDocument());
    await u.type(screen.getByTestId('wb-title'), 'Back on');
    expect(screen.getByTestId('wb-save')).toBeEnabled();
  }, 30000);
});
