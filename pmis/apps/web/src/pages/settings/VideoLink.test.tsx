import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { VideoLink } from '@/api/videoLink';
import { renderApp, signIn } from '@/test/utils';
import { eventAllowed } from './OutboundSettings';
import { SettingsRoutes } from './Settings';
import { videoLinkUrlOk } from './VideoLink';

/** Video meeting link (migration 8031, AH-52): OFF by default, https only, System Admin only, reason and If-Match. A chat destination may listen to any kind. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('Video meeting link', () => {
  it('is off by default, validates the link, and the meeting link follows the setting', async () => {
    await signIn('pm');
    const cfg = await api.get<VideoLink>('/settings/video-link');
    expect(cfg).toMatchObject({ enabled: false, url: '', version: 0 });
    expect((await api.get<{ url: string | null }>('/meetings/m1/video-link')).url).toBeNull();
    const put = (version: number, body: { enabled: boolean; url: string; reason: string }) => api.put<VideoLink>('/settings/video-link', { version, body });
    const ok = { enabled: true, url: 'https://meet.example.com/room/{id}', reason: 'video link test' };
    expect(await errCode(put(4, ok))).toBe('412:precondition_failed');
    expect(await errCode(put(0, { ...ok, url: 'http://meet.example.com/x' }))).toBe('422:validation_failed');
    expect(await errCode(put(0, { ...ok, url: '' }))).toBe('422:validation_failed');
    expect(await errCode(put(0, { ...ok, reason: 'x' }))).toBe('422:validation_failed');
    await put(0, ok);
    expect((await api.get<{ url: string | null }>('/meetings/m1/video-link')).url).toBe('https://meet.example.com/room/m1');
  });

  it('checks the link format and which kinds each destination may listen to', () => {
    expect(videoLinkUrlOk('')).toBe(true);
    expect(videoLinkUrlOk('https://meet.example.com/a')).toBe(true);
    expect(videoLinkUrlOk('http://meet.example.com/a')).toBe(false);
    expect(videoLinkUrlOk('https://a b')).toBe(false);
    expect(eventAllowed('chat', 'approval_due')).toBe(true);
    expect(eventAllowed('chat', 'sla_escalation')).toBe(true);
    expect(eventAllowed('chat', 'record_approved')).toBe(true);
    expect(eventAllowed('webhook', 'approval_due')).toBe(false);
    expect(eventAllowed('email', 'sla_escalation')).toBe(false);
    expect(eventAllowed('webhook', 'record_approved')).toBe(true);
  });

  it('shows the screen and saves with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/video-link' });
    const u = userEvent.setup();
    expect(await screen.findByTestId('videolink-url')).toBeInTheDocument();
    expect(screen.getByTestId('videolink-save')).toBeDisabled();
    await u.click(screen.getByTestId('videolink-enabled'));
    expect(await screen.findByTestId('videolink-invalid')).toBeInTheDocument();
    await u.type(screen.getByTestId('videolink-url'), 'https://meet.example.com/team');
    await u.click(screen.getByTestId('videolink-save'));
    await u.type(await screen.findByTestId('videolink-dialog-reason'), 'turn the video link on');
    await u.click(screen.getByTestId('videolink-dialog-submit'));
    await waitFor(async () => expect(await api.get<VideoLink>('/settings/video-link')).toMatchObject({ enabled: true, url: 'https://meet.example.com/team' }));
  });
});
