import { describe, expect, it } from 'vitest';
import { chatUrlProblem, destinationFormat, isMaskedChatTarget, maskChatUrl, withFormat } from '../src/integrations/outbound.service';
import { chatText, OUTBOUND_EVENT_KINDS } from '../src/integrations/outbound.schema';

/** N-094 (contract 0.15.2785): the chat destination takes Slack and Teams incoming-webhook hosts only; the list shows the host, never the path. */
describe('chat webhook destination', () => {
  it('accepts Slack and Teams hosts and nothing else', () => {
    expect(chatUrlProblem('https://hooks.slack.com/services/T000/B000/XXXX')).toBeNull();
    expect(chatUrlProblem('https://contoso.webhook.office.com/webhookb2/abc')).toBeNull();
    expect(chatUrlProblem('https://prod-1.westus.logic.azure.com:8443/workflows/x')).not.toBeNull();
    expect(chatUrlProblem('http://hooks.slack.com/services/x')).not.toBeNull();
    expect(chatUrlProblem('https://evil.example.com/hooks.slack.com')).not.toBeNull();
    expect(chatUrlProblem('https://user:pw@hooks.slack.com/x')).not.toBeNull();
    expect(chatUrlProblem('not a url')).not.toBeNull();
  });
  it('masks the path and recognises the masked value', () => {
    const m = maskChatUrl('https://hooks.slack.com/services/T000/B000/XXXX');
    expect(m).toBe('https://hooks.slack.com/\u2026');
    expect(m).not.toContain('XXXX');
    expect(isMaskedChatTarget(m)).toBe(true);
    expect(isMaskedChatTarget('https://hooks.slack.com/services/x')).toBe(false);
  });
  it('lists the two chat kinds among the event kinds', () => {
    expect(OUTBOUND_EVENT_KINDS).toEqual(expect.arrayContaining(['approval_due', 'sla_escalation']));
  });

  it('works out the format from the kind and the host', () => {
    expect(destinationFormat('chat', 'https://hooks.slack.com/services/T/B/x')).toBe('slack');
    expect(destinationFormat('chat', 'https://acme.webhook.office.com/webhookb2/x')).toBe('teams');
    expect(destinationFormat('webhook', 'https://example.com/h')).toBe('signed');
    expect(destinationFormat('email', 'a@b.co')).toBe('signed');
  });

  it('adds format to every destination of an overview', () => {
    const j = withFormat({ enabled: true, destinations: [{ kind: 'chat', target: 'https://hooks.slack.com/\u2026' }, { kind: 'email', target: 'a@b.co' }] });
    expect(((j.destinations as unknown) as { format: string }[]).map((d) => d.format)).toEqual(['slack', 'signed']);
  });

  it('the message is the product name, the kind and the title, on one line, at most 300 characters of title', () => {
    expect(chatText({ event: 'task_assigned', title: 'Survey at site 7' })).toBe('PMIS: task assigned - Survey at site 7');
    expect(chatText({ event: 'import_batch', title: 'a\nb\r\nc' })).toBe('PMIS: import batch - a b c');
    expect(chatText({ event: 'absence_alert', title: 'x'.repeat(500) }).length).toBe('PMIS: absence alert - '.length + 300);
    expect(chatText({})).toBe('PMIS: notice');
    expect(chatText({ event: 'followed_change', title: 'Register X' }, 'Site PM')).toBe('Site PM: followed change - Register X');
  });
});
