/**
 * CON-07: Microsoft retired Office 365 connectors in Teams; the legacy
 * MessageCard payload is no longer rendered with its buttons by Workflows
 * webhooks. Every Teams webhook card this system sends is therefore an
 * Adaptive Card attachment in the Workflows message envelope. Pure builders
 * only: the caller owns transport, sealing and the enabled switch (the Teams
 * kind ships OFF until an admin saves a webhook URL and activates it).
 */

export interface TeamsCardInput {
  title: string;
  text: string;
  subtitle?: string;
  /** Absolute https link for the card's Open button; omitted = no button. */
  openUrl?: string | null;
  openLabel?: string;
}

const clip = (v: string, max: number): string => v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max);

/** Only an absolute https URL may ride the Open button (never javascript:/data:). */
export function teamsOpenUrlProblem(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return 'The Open link must be an https URL.'; }
  if (u.protocol !== 'https:' || u.username || u.password) return 'The Open link must be an https URL without credentials.';
  return null;
}

/**
 * The Workflows webhook payload: a message envelope carrying one Adaptive
 * Card attachment. This is the format a Power Automate / Workflows incoming
 * webhook renders in the channel, including the Action.OpenUrl button.
 */
export function buildTeamsAdaptiveCard(input: TeamsCardInput): Record<string, unknown> {
  const title = clip(input.title.trim(), 300) || 'Notification';
  const body: Record<string, unknown>[] = [
    { type: 'TextBlock', text: title, weight: 'Bolder', size: 'Medium', wrap: true },
  ];
  if (input.subtitle && input.subtitle.trim() !== '') {
    body.push({ type: 'TextBlock', text: clip(input.subtitle.trim(), 300), isSubtle: true, spacing: 'None', wrap: true });
  }
  if (input.text && input.text.trim() !== '') {
    body.push({ type: 'TextBlock', text: clip(input.text.trim(), 4000), wrap: true });
  }
  const actions: Record<string, unknown>[] = [];
  if (input.openUrl && !teamsOpenUrlProblem(input.openUrl)) {
    actions.push({ type: 'Action.OpenUrl', title: clip(input.openLabel?.trim() || 'Open', 60), url: input.openUrl });
  }
  return {
    type: 'message',
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      contentUrl: null,
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        type: 'AdaptiveCard',
        version: '1.5',
        body,
        ...(actions.length ? { actions } : {}),
      },
    }],
  };
}

/** Hosts of the retired Office 365 connector webhooks (buttons no longer render). */
export function isRetiredTeamsConnectorHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'webhook.office.com' || h.endsWith('.webhook.office.com');
}

/** Hosts a current Workflows (Power Automate) incoming webhook is served from. */
export function isTeamsWorkflowsHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h.endsWith('.logic.azure.com') || h.endsWith('.environment.api.powerplatform.com');
}

/**
 * The warning shown when an admin saves or tests a retired-connector URL:
 * the message may still arrive as text, but its card and Open button will
 * not render, so a Workflows webhook must replace it. Null = no warning.
 */
export function teamsWebhookWarning(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  let u: URL;
  try { u = new URL(rawUrl); } catch { return null; }
  if (isRetiredTeamsConnectorHost(u.hostname)) {
    return 'This is a retired Office 365 connector webhook (*.webhook.office.com): Microsoft closed those connectors, so the card and its Open button will not render. Create a Workflows webhook in Teams (Workflows > Post to a channel when a webhook request is received) and save that URL instead.';
  }
  return null;
}

/**
 * Payload for one outbound chat destination, chosen by its host: Slack keeps
 * its text payload, every Teams host (Workflows or legacy) receives the
 * Adaptive Card envelope, so no destination is ever sent a MessageCard again.
 */
export function chatDestinationPayload(rawUrl: string, title: string, openUrl?: string | null): Record<string, unknown> {
  let host = '';
  try { host = new URL(rawUrl).hostname.toLowerCase(); } catch { host = ''; }
  if (host === 'hooks.slack.com') return { text: clip(title, 300) };
  return buildTeamsAdaptiveCard({ title, text: '', openUrl: openUrl ?? null });
}

/** The card-format facts the Settings screen shows (help + retired-host rule). */
export function teamsCardFormatInfo(): Record<string, unknown> {
  return {
    format: 'adaptive_card',
    envelope: 'message',
    content_type: 'application/vnd.microsoft.card.adaptive',
    legacy_message_card_enabled: false,
    retired_host_suffix: '.webhook.office.com',
    workflows_hosts: ['*.logic.azure.com', '*.environment.api.powerplatform.com'],
    help: 'In Teams open Workflows, choose "Post to a channel when a webhook request is received", pick the team and channel, then copy the generated webhook URL into the Teams webhook URL field here and test the connection. The test posts an Adaptive Card with an Open button.',
  };
}
