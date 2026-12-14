import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { aiAskSessions, aiConfig, save } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { AskAboutRecordButton } from './AskAboutRecord';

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
