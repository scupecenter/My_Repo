import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { aiAskSessions, aiConfig, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { AskAboutRecordButton } from './AskAboutRecord';
import { AskExperience } from './AskExperience';

/** Ask memory on the record ask button (contract 0.15.9734): sessions appear only with both switches on; a session
 *  carries the follow-up questions until deleted. */
describe('ask-about-record sessions (0.15.9734)', () => {
  it('memory off: no session row, the ask stays single-shot', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.ask = true;
    aiConfig().features.ask_memory = false;
    save();
    renderApp(<AskAboutRecordButton kind="company" id="c1" testid="a" />);
    await u.click(await screen.findByTestId('a-open'));
    expect(screen.queryByTestId('a-sessions')).not.toBeInTheDocument();
    await u.type(screen.getByTestId('a-question'), 'One question');
    await u.click(screen.getByTestId('a-run'));
    expect(await screen.findByTestId('a-answer')).toBeInTheDocument();
  });

  it('memory on: start a session, follow up inside it, delete it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.ask = true;
    aiConfig().features.ask_memory = true;
    save();
    renderApp(<AskAboutRecordButton kind="company" id="c1" testid="a" />);
    await u.click(await screen.findByTestId('a-open'));
    await u.click(await screen.findByTestId('a-session-new'));
    expect(await screen.findByTestId('a-session-active')).toBeInTheDocument();
    expect(aiAskSessions()).toHaveLength(1);
    await u.type(screen.getByTestId('a-question'), 'First question');
    await u.click(screen.getByTestId('a-run'));
    expect(await screen.findByTestId('a-answer')).toBeInTheDocument();
    expect(aiAskSessions()[0]?.turns).toHaveLength(1);
    expect(aiAskSessions()[0]?.title).toBe('First question');
    await u.type(screen.getByTestId('a-question'), 'And then?');
    await u.click(screen.getByTestId('a-run'));
    expect(aiAskSessions()[0]?.turns).toHaveLength(2);
    expect(screen.getByTestId('a-question')).toHaveValue('');
    await u.click(screen.getByTestId('a-session-delete'));
    expect(await screen.findByTestId('a-session-new')).toBeInTheDocument();
    expect(aiAskSessions()).toHaveLength(0);
  });

  it('bundle state bar, clarification options and proposal conversion render from the bundle', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.ask = true;
    aiConfig().features.ask_memory = true;
    save();
    renderApp(<AskAboutRecordButton kind="company" id="c1" testid="a" />);
    await u.click(await screen.findByTestId('a-open'));
    expect(await screen.findByTestId('a-state')).toBeInTheDocument();
    await u.click(await screen.findByTestId('a-session-new'));
    await u.type(screen.getByTestId('a-question'), 'Please fix the number');
    await u.click(screen.getByTestId('a-run'));
    expect(await screen.findByTestId('a-clarification')).toBeInTheDocument();
    await u.click(screen.getByTestId('a-clarify-report_definition'));
    expect(await screen.findByTestId('a-answer')).toBeInTheDocument();
    expect(screen.getByTestId('a-plan')).toBeInTheDocument();
    await u.click(screen.getByTestId('a-convert-decision'));
    expect((aiAskSessions()[0]?.state?.proposals as unknown[])?.length).toBe(1);
  });
});

/**
 * Save an AI answer as a report (contract 0.15.9589) inside the ONE Ask
 * experience (9940): the save button shows only in the AI mode read_write;
 * a saved answer offers the Markdown and CSV exports. The record entry
 * opens this same experience, so there is no parallel answer surface.
 */
async function ask(u: ReturnType<typeof userEvent.setup>) {
  const cur = await api.get<{ version: number }>('/settings/ask-features');
  await api.put('/settings/ask-features', { version: cur.version, body: { reason: 'Saved answer test', enabled: true } });
  renderApp(<AskExperience />);
  await u.type(await screen.findByTestId('ask-input'), 'digest please');
  await u.click(screen.getByTestId('ask-send'));
  await screen.findByTestId('ask-answer');
}

describe('Ask experience: save an answer as a report', () => {
  it('read_write mode: save the answer, see the saved line and the two export links', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    Object.assign(aiConfig(), { access: 'read_write', features: { ...aiConfig().features, ask: true } });
    await ask(u);
    await u.click(await screen.findByTestId('ask-save-report'));
    expect(await screen.findByTestId('ask-saved-report')).toBeInTheDocument();
    expect(screen.getByTestId('ask-export-md').getAttribute('href')).toMatch(/\/ai\/answers\/[^/]+\/export\?format=md$/);
    expect(screen.getByTestId('ask-export-csv').getAttribute('href')).toMatch(/format=csv$/);
    expect(screen.queryByTestId('ask-save-report')).not.toBeInTheDocument();
  });

  it('read mode: the answer shows but there is no save button', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    Object.assign(aiConfig(), { access: 'read', features: { ...aiConfig().features, ask: true } });
    await ask(u);
    await waitFor(() => expect(screen.queryByTestId('ask-save-report')).not.toBeInTheDocument());
  });
});
