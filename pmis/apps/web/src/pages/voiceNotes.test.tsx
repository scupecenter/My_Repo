import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signIn } from '@/test/utils';
import { App } from '@/App';
import { api } from '@/api/client';
import { VoiceNotes } from '@/components/VoiceNotes';

const SITE = '00000000-0000-4000-8000-0000000000a9';

describe('voice notes', () => {
  it('shows nothing while the switch is off', async () => {
    await signIn('pm');
    const { container } = renderApp(<VoiceNotes targetType="site" targetId={SITE} />, { route: '/' });
    await new Promise((r) => setTimeout(r, 150));
    expect(container.querySelector('[data-testid^="voice-site"]')).toBeNull();
  });

  it('the setting turns it on, with retention empty (never) by default and a reason on save', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/voice' });
    const user = userEvent.setup();
    expect(await screen.findByTestId('page-vns')).toBeInTheDocument();
    expect((screen.getByTestId('vns-enabled') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('vns-days') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('vns-purge')).toBeDisabled();
    await user.click(screen.getByTestId('vns-enabled'));
    await user.click(screen.getByTestId('vns-save'));
    await user.type(await screen.findByRole('textbox', { name: /reason|السبب/i }), 'Field trial of voice notes');
    await user.click(screen.getByTestId('vns-dialog-submit').closest('button') ?? screen.getByTestId('vns-dialog-submit'));
    await waitFor(() => expect((screen.getByTestId('vns-enabled') as HTMLInputElement).checked).toBe(true));
  });

  it('refuses a retention below 30 days in the form', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/voice' });
    const user = userEvent.setup();
    await screen.findByTestId('page-vns');
    await user.type(screen.getByTestId('vns-days'), '7');
    expect(screen.getByTestId('vns-save')).toBeDisabled();
  });

  it('lists a note, takes a typed transcript and lets the author withdraw it', async () => {
    await signIn('pm');
    await api.put('/voice-notes/config', { version: 0, body: { enabled: true, reason: 'Field trial of voice notes' } });
    const fd = new FormData();
    fd.append('target_type', 'site'); fd.append('target_id', SITE); fd.append('duration_ms', '4200'); fd.append('file', new Blob(['x'], { type: 'audio/webm' }), 'note');
    const note = await api.post<{ id: string }>('/voice-notes', { idempotencyKey: 'k1', body: fd });
    renderApp(<VoiceNotes targetType="site" targetId={SITE} />, { route: '/' });
    const user = userEvent.setup();
    expect(await screen.findByTestId(`voice-note-${note.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`voice-audio-${note.id}`).getAttribute('src')).toContain(`/voice-notes/${note.id}/audio`);
    await user.click(screen.getByTestId(`voice-transcript-edit-${note.id}`));
    await user.type(screen.getByTestId(`voice-transcript-input-${note.id}`), 'Cable tray is blocked');
    await user.click(screen.getByTestId(`voice-transcript-save-${note.id}`));
    expect(await screen.findByTestId(`voice-transcript-${note.id}`)).toHaveTextContent('Cable tray is blocked');
    await user.click(screen.getByTestId(`voice-withdraw-${note.id}`));
    await user.type(await screen.findByRole('textbox', { name: /reason|السبب/i }), 'Recorded by mistake');
    await user.click(screen.getByTestId(`voice-withdraw-dialog-${note.id}-submit`).closest('button') ?? screen.getByTestId(`voice-withdraw-dialog-${note.id}-submit`));
    await waitFor(() => expect(screen.queryByTestId(`voice-note-${note.id}`)).toBeNull());
  });
});
