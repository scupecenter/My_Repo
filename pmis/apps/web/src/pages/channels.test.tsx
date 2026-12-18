import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import { resetCollab } from '@/mocks/handlers.collab';
import { renderApp, signIn } from '@/test/utils';
import { Channels } from './Channels';

const open = () => renderApp(<Routes><Route path="/channels" element={<Channels />} /></Routes>, { route: '/channels' });
beforeEach(() => resetCollab());

describe('chat channels and calls (FT-41)', () => {
  it('lists channels, posts a message and a threaded reply', async () => {
    await signIn('pm');
    open();
    await userEvent.click(await screen.findByTestId('channel-general'));
    await userEvent.type(await screen.findByTestId('channel-text'), 'site 12 is ready');
    await userEvent.click(screen.getByTestId('channel-send'));
    expect(await screen.findByText(/site 12 is ready/)).toBeInTheDocument();
    await userEvent.click(screen.getByText(en.channels.reply));
    await userEvent.type(screen.getByTestId('channel-text'), 'thanks');
    await userEvent.click(screen.getByTestId('channel-send'));
    expect(await screen.findByText(/thanks/)).toBeInTheDocument();
  });

  it('joins a public channel and creates a new one', async () => {
    await signIn('pm');
    open();
    await userEvent.click(await screen.findByTestId('channel-ops'));
    await userEvent.click(await screen.findByTestId('channel-join'));
    expect(await screen.findByTestId('channel-text')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('channel-name'), 'Bad Name');
    expect(screen.getByTestId('channel-create')).toBeDisabled();
    await userEvent.clear(screen.getByTestId('channel-name'));
    await userEvent.type(screen.getByTestId('channel-name'), 'field-teams');
    await userEvent.click(screen.getByTestId('channel-create'));
    expect(await screen.findByTestId('channel-field-teams')).toBeInTheDocument();
  });

  it('refuses a call while the Calls switch is off', async () => {
    await signIn('pm');
    open();
    await userEvent.click(await screen.findByTestId('channel-general'));
    await userEvent.type(await screen.findByTestId('call-provider'), 'Meet');
    await userEvent.type(screen.getByTestId('call-url'), 'http://nope');
    expect(screen.getByTestId('call-start')).toBeDisabled();
    await userEvent.clear(screen.getByTestId('call-url'));
    await userEvent.type(screen.getByTestId('call-url'), 'https://meet.example/abc');
    await userEvent.click(screen.getByTestId('call-start'));
    await waitFor(() => expect(screen.getByTestId('call-error')).toBeInTheDocument());
  });
});
