import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { MediaTimelapse } from './MediaTimelapse';

/** N-131 (contract 0.15.2550): the photo timelapse of one site, off until a System Admin switches it on in Settings > Documents > Media. */
const open = (route = '/library/timelapse') => renderApp(<Routes><Route path="/library/timelapse" element={<MediaTimelapse />} /></Routes>, { route });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('photo timelapse', () => {
  it('is off by default and says where to switch it on', async () => {
    await signIn('pm');
    const s = await api.get<{ enabled: boolean }>('/media/timelapse/settings');
    expect(s.enabled).toBe(false);
    open();
    expect(await screen.findByTestId('tl-off')).toBeInTheDocument();
    expect(screen.queryByTestId('tl-site-search')).toBeNull();
  }, 30_000);

  it('once on, plays through the frames of a site, jumps with the slider and opens the compare against the first frame', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/media/timelapse/settings');
    await api.put('/media/timelapse/settings', { version: cur.version, body: { enabled: true, group_by: 'day', max_frames: 60, include_snag_photos: true, frame_ms: 300, reason: 'Switch the timelapse on for the test' } });
    const u = userEvent.setup();
    open('/library/timelapse?site=00000000-0000-4000-8000-000000000001');
    expect(await screen.findByTestId('tl-player')).toHaveAttribute('data-frames', '3');
    expect(screen.getByTestId('tl-counter')).toHaveTextContent('1 / 3');
    expect(screen.getByTestId('tl-compare')).toBeDisabled();
    await u.click(screen.getByTestId('tl-next'));
    expect(screen.getByTestId('tl-counter')).toHaveTextContent('2 / 3');
    expect(screen.getByTestId('tl-compare')).toBeEnabled();
    await u.click(screen.getByTestId('tl-play'));
    await waitFor(() => expect(screen.getByTestId('tl-counter')).toHaveTextContent('3 / 3'), { timeout: 3000 });
    expect(screen.getByTestId('tl-caption')).toHaveTextContent('2026-11-20');
    await u.click(screen.getByTestId('tl-strip-0'));
    expect(screen.getByTestId('tl-counter')).toHaveTextContent('1 / 3');
    await u.click(screen.getByTestId('tl-strip-2'));
    await u.click(screen.getByTestId('tl-compare'));
    expect(await screen.findByTestId('media-compare-dialog')).toBeInTheDocument(); // before = first frame, after = the chosen frame
  }, 30_000);

  it('the server refuses a bad value, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/media/timelapse/settings');
    const body = { enabled: true, group_by: 'week', max_frames: 40, include_snag_photos: true, frame_ms: 900, reason: 'Range test' };
    expect(await errCode(api.put('/media/timelapse/settings', { version: cur.version, body: { ...body, group_by: 'year' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/media/timelapse/settings', { version: cur.version, body: { ...body, max_frames: 5 } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/media/timelapse/settings', { version: cur.version, body: { ...body, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/media/timelapse/settings', { version: cur.version + 5, body }))).toBe('412:precondition_failed');
  }, 30_000);
});
