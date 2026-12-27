/**
 * Connector acceptance framework (Cold Start / Live Test Connection /
 * Round-Trip): one closed registry of every connector surface in the
 * product, and the fail-closed verdict over recorded evidence.
 *
 * The contract for every connector is activation-only: an admin enters the
 * data/key the customer IT department supplies on the Settings screen, the
 * secret is sealed and never shown, the connection test runs the provider
 * protocol, and activation needs no server environment edit and no code.
 * Acceptance therefore proves three things per connector, in order:
 *   1. cold_start  — from a fresh install with the connector OFF, the
 *      screen alone accepts the IT-supplied data and saves it sealed.
 *   2. live_test   — Test Connection against the real provider with the
 *      stored credential passes and is recorded.
 *   3. round_trip  — one real operation goes out and its result is read
 *      back (message delivered, event synced both ways, envelope sent and
 *      callback received, ...), then any test artefact is cleaned up.
 * Evidence is recorded by tools/acceptance/connector-acceptance.mjs (or
 * attested by the operator for the screen-only steps) into an evidence
 * file; evaluateAcceptance() is the verdict: a connector is accepted only
 * when all three phases passed, in order, with fresh evidence. Missing,
 * failed, out-of-order or stale evidence is NOT accepted (fail closed) —
 * never a partial pass, never a silent skip.
 */

export type AcceptancePhase = 'cold_start' | 'live_test' | 'round_trip';

export const ACCEPTANCE_PHASES: readonly AcceptancePhase[] = ['cold_start', 'live_test', 'round_trip'];

/** Evidence older than this no longer proves acceptance (re-run the phases). */
export const EVIDENCE_MAX_AGE_DAYS = 30;

export interface ConnectorAcceptance {
  /** Stable key used in evidence files and the runner script. */
  key: string;
  displayName: string;
  /** Settings screen where IT data is entered (screen-only activation). */
  screen: string;
  /** What customer IT must supply; entered on the screen, never in .env. */
  itData: string;
  coldStart: string;
  /** Live Test Connection: the real endpoint or screen action, and the pass word. */
  liveTest: string;
  /** One real operation out and read back, with cleanup. */
  roundTrip: string;
}

const ext = (
  kind: string,
  displayName: string,
  itData: string,
  liveTest: string,
  roundTrip: string,
): ConnectorAcceptance => ({
  key: `ext_${kind}`,
  displayName,
  screen: 'Settings > Integrations > External integrations',
  itData,
  coldStart: `From OFF, enter ${itData} on the screen; the secret saves sealed and is never shown again.`,
  liveTest,
  roundTrip,
});

export const CONNECTOR_ACCEPTANCE: readonly ConnectorAcceptance[] = [
  // External-integration kinds (EXT_KINDS in external-integrations.service).
  ext('scim', 'SCIM provisioning', 'the IdP SCIM base URL and bearer token',
    'POST /settings/integrations/connections/scim/test answers ok with the stored token.',
    'Provision one test user through SCIM, read it back in the directory, then deactivate it.'),
  ext('esign', 'E-signature', 'the provider base URL and API key',
    'POST /settings/integrations/connections/esign/test answers ok with the stored key.',
    'Send one test envelope to the admin, receive the signed callback, archive the envelope.'),
  ext('erp', 'ERP sync', 'the ERP https base URL, API secret and company code',
    'POST /settings/integrations/connections/erp/test answers ok; the ext_sync loop activation test (99984) passes its prerequisites.',
    'Push one test record to the ERP and read its ERP reference back; reverse the test record.'),
  ext('jira', 'Jira sync', 'the Jira https base URL, API token and project key',
    'POST /settings/integrations/connections/jira/test answers ok; the jira_sync loop activation test (99984) passes its prerequisites.',
    'Create one test issue from the system, read it back from Jira, close it in both places.'),
  ext('release', 'Release management', 'the release provider URL and token',
    'POST /settings/integrations/connections/release/test answers ok with the stored token.',
    'Publish one draft release to the provider, read its state back, withdraw it.'),
  ext('teams', 'Microsoft Teams', 'tenant id, client id/secret, organizer UPN, team and channel ids',
    'POST /settings/integrations/external/teams/test-connection records ok (token, organizer, channel).',
    'Create one test meeting, read it back from Graph, cancel it; post one channel message and read it back.'),
  ext('slack', 'Slack', 'the bot token or incoming-webhook URL and channel',
    'POST /settings/integrations/external/slack/test-connection records ok.',
    'Post one test message to the channel and read it back through the events feed.'),
  ext('zoom', 'Zoom', 'account id, client id/secret (server-to-server) or the OAuth app',
    'POST /settings/integrations/external/zoom/test records ok with the stored credential.',
    'Create one test meeting with an invitee, read it back, cancel it; the webhook receipt is recorded.'),
  ext('google_meet', 'Google Meet', 'the Google OAuth client id/secret and the linked account',
    'POST /settings/integrations/external/google-meet/test-connection records ok.',
    'Create one test Meet conference on a Connect meeting, read it back, cancel it.'),
  ext('sharepoint', 'SharePoint files', 'tenant id, client id/secret and the site/library ids',
    'POST /settings/integrations/external/sharepoint/test-connection records ok.',
    'Upload one test file to the library, read it back, delete it.'),
  ext('onedrive', 'OneDrive files', 'tenant id, client id/secret and the drive/folder ids',
    'POST /settings/integrations/external/onedrive/test-connection records ok.',
    'Upload one test file to the drive, read it back, delete it.'),
  ext('google_calendar', 'Google Calendar sync', 'the Google OAuth client id/secret, linked account and chosen calendars',
    'POST /settings/integrations/external/google_calendar/calendar/connection-test records ok.',
    'Create one test meeting, synchronize, read the event back from Google, delete it, synchronize again and prove the tombstone.'),
  ext('outlook_calendar', 'Outlook calendar sync', 'tenant id, client id/secret, linked account and chosen calendars',
    'POST /settings/integrations/external/outlook_calendar/calendar/connection-test records ok.',
    'Create one test meeting, synchronize, read the event back from Outlook, delete it, synchronize again and prove the tombstone.'),
  // Generic framework connection (admin-defined providers).
  {
    key: 'framework_connection',
    displayName: 'Generic integration-framework connection',
    screen: 'Settings > Integrations > Connections',
    itData: 'provider base URL, test path, auth type and the API key or OAuth client',
    coldStart: 'From OFF, add the connection on the screen; the secret/token saves sealed in the vault and is never shown.',
    liveTest: 'POST /settings/integrations/connections/{key}/test answers ok and the outcome is recorded on the connection.',
    roundTrip: 'Run one real provider operation through the connection and read the result back; disable and re-enable from the screen.',
  },
  // Mail transports (one sealed store, one screen).
  ...(['smtp', 'resend', 'sendgrid', 'mailgun'] as const).map((provider) => ({
    key: `mail_${provider}`,
    displayName: provider === 'smtp' ? 'Email (SMTP)' : `Email API (${provider})`,
    screen: 'Settings > Email channel',
    itData: provider === 'smtp'
      ? 'SMTP host, port, TLS mode, username, password and from address'
      : `the ${provider} API key, from address${provider === 'mailgun' ? ' and sending domain' : ''}`,
    coldStart: 'From OFF, enter the transport data on the screen; the password/key saves sealed and is never shown.',
    liveTest: 'POST /admin/mail/test delivers the test mail through the chosen provider protocol and records ok.',
    roundTrip: 'Queue one real notification mail, prove delivery in the outbox (sent, provider id where given), and confirm receipt in the admin mailbox.',
  })),
  {
    key: 'web_push',
    displayName: 'Web Push (VAPID)',
    screen: 'Settings > Web push',
    itData: 'the VAPID subject (mailto: or https URL); keys are generated server-side at first activation',
    coldStart: 'From OFF, activate on the screen; the private key is generated and sealed write-only, subscriptions list masked.',
    liveTest: 'Send the test push to the admin own browsers from the screen and record the accepted result.',
    roundTrip: 'Trigger one real notification, prove the push arrives on the subscribed browser and the subscription last-push stamp updates; remove the test subscription.',
  },
  // Notification channels (central notifications unit).
  ...(['whatsapp', 'sms', 'telegram'] as const).map((channel) => ({
    key: `channel_${channel}`,
    displayName: `Notification channel (${channel})`,
    screen: 'Settings > Integrations > Outbound channels',
    itData: channel === 'whatsapp'
      ? 'the WhatsApp sender phone-number id and access token (approved template name/language where required)'
      : channel === 'sms'
        ? 'the SMS provider, sender id and API key'
        : 'the Telegram bot token and the destination chat id',
    coldStart: 'From OFF (master switch and channel), enter the sender and key on the screen; the key saves sealed and is never shown.',
    liveTest: 'Queue the channel test message to the admin destination (POST /settings/integrations/outbound/destinations/{id}/test) and record delivery.',
    roundTrip: 'Send one real notification through the channel, prove the delivery row ends sent with the provider id, and confirm receipt on the device.',
  })),
  {
    key: 'channel_custom',
    displayName: 'Admin-defined notification channel',
    screen: 'Settings > Integrations > Outbound channels',
    itData: 'the https endpoint, auth shape, sender, payload template and secret',
    coldStart: 'From OFF, define the channel on the screen; the secret saves sealed and is never shown.',
    liveTest: 'Queue the destination test message and record the provider acceptance.',
    roundTrip: 'Send one real notification, prove the delivery row ends sent, and confirm receipt at the endpoint.',
  },
  {
    key: 'outbound_webhook',
    displayName: 'Outbound webhook destinations',
    screen: 'Settings > Integrations > Outbound',
    itData: 'the destination https URL and signing secret',
    coldStart: 'From OFF, add the destination on the screen; the signing secret saves sealed and is never shown.',
    liveTest: 'POST /settings/integrations/outbound/destinations/{id}/test queues the test delivery and it ends sent.',
    roundTrip: 'Trigger one real event, prove the signed delivery arrives and verifies at the receiver, and the delivery row records the answer.',
  },
  {
    key: 'inbound_source',
    displayName: 'Inbound integration sources',
    screen: 'Settings > Integrations > Inbound',
    itData: 'the source definition and its scoped API key (issued on the screen)',
    coldStart: 'From OFF, create the source and issue its key on the screen; the key is shown once at issue and stored hashed.',
    liveTest: 'Pull once from the screen (POST /settings/integrations/inbound/sources/{id}/pull) and record the accepted result.',
    roundTrip: 'Send one real inbound record with the issued key, prove it lands as a proposal, decide it, and revoke the test key.',
  },
  {
    key: 'ai_provider',
    displayName: 'AI provider',
    screen: 'Settings > AI',
    itData: 'the provider endpoint, default model and API key (or the local server address)',
    coldStart: 'From OFF, enter the endpoint/model/key on the screen; the key saves sealed and is never shown.',
    liveTest: 'POST /settings/ai/test answers ok with the saved endpoint, model and sealed key.',
    roundTrip: 'Run one real Ask/AI call, prove the answer returns and the call is recorded in the AI cost ledger.',
  },
  {
    key: 'google_maps',
    displayName: 'Google Maps',
    screen: 'Settings > Maps',
    itData: 'the Google Maps API key (write-only on the screen)',
    coldStart: 'From OFF, enter the key on the screen; it is never shown again and OpenStreetMap stays the default without it.',
    liveTest: 'Open a site map from the screen and prove Google tiles/geocoding answer with the stored key.',
    roundTrip: 'Geocode one real site address, save the coordinates back to the site, and prove the map pin reads them.',
  },
  {
    key: 'github',
    displayName: 'GitHub',
    screen: 'Settings > Integrations > GitHub',
    itData: 'the repository link and its webhook secret',
    coldStart: 'From OFF, link the repository on the screen; the webhook secret saves sealed and is never shown.',
    liveTest: 'Send the GitHub webhook ping and prove the delivery is accepted and recorded.',
    roundTrip: 'Push one test commit/PR event, prove the link row updates in the system, then unlink the test repository.',
  },
  {
    key: 'email_in',
    displayName: 'Email-in',
    screen: 'Settings > Email-in',
    itData: 'the inbound mailbox address and its routing rules',
    coldStart: 'From OFF, enter the mailbox and rules on the screen; no server mailbox edit is needed.',
    liveTest: 'Send one mail to the inbound address and prove it is received and recorded.',
    roundTrip: 'Reply to a real notification by email, prove the reply lands on the right record as a draft, review and discard it.',
  },
  {
    key: 'external_monitor',
    displayName: 'External monitoring heartbeat',
    screen: 'Settings > System health',
    itData: 'the monitor https ping URL and interval (the monitor alert rule is configured at the monitor)',
    coldStart: 'From OFF, enter the https URL and interval on the screen; the payload is status/version/uptime only.',
    liveTest: 'POST /settings/external-monitor/ping is accepted by the monitor and recorded.',
    roundTrip: 'Enable the heartbeat, prove pings arrive at the configured interval, then silence it (disable) and prove the monitor alert fires; re-enable.',
  },
  {
    key: 'report_external_source',
    displayName: 'Report Center external data source',
    screen: 'Settings > Report Center > External sources',
    itData: 'the source https URL and its sealed secret',
    coldStart: 'From OFF, add the source on the screen; the secret saves sealed and is never shown.',
    liveTest: 'POST /exports/external-sources/{id}/test answers ok with the stored secret.',
    roundTrip: 'Read the source live into one dashboard widget, prove the values render, then deactivate the source.',
  },
];

export interface AcceptanceEvidence {
  connector: string;
  phase: AcceptancePhase;
  ok: boolean;
  /** ISO timestamp of the run. */
  at: string;
  /** What was proved, in words; never a secret, token or provider body. */
  detail: string;
  /** Who/what recorded it: the runner script or the operator name. */
  recordedBy: string;
}

export interface ConnectorVerdict {
  key: string;
  accepted: boolean;
  /** Phases still missing, failed, out of order or stale; empty when accepted. */
  blockers: string[];
}

export interface AcceptanceVerdict {
  accepted: boolean;
  connectors: ConnectorVerdict[];
  /** Evidence naming a connector outside the registry: never accepted silently. */
  unknownConnectors: string[];
}

/**
 * The fail-closed verdict. A connector is accepted only when the latest
 * evidence for each of the three phases is a pass, the passes are in phase
 * order, and none is older than EVIDENCE_MAX_AGE_DAYS. Anything else —
 * missing, failed, out of order, stale, or evidence for an unknown
 * connector — blocks acceptance and names the blocker.
 */
export function evaluateAcceptance(
  evidence: readonly AcceptanceEvidence[],
  now: Date = new Date(),
  registry: readonly ConnectorAcceptance[] = CONNECTOR_ACCEPTANCE,
): AcceptanceVerdict {
  const known = new Set(registry.map((c) => c.key));
  const unknownConnectors = [...new Set(evidence.map((e) => e.connector).filter((k) => !known.has(k)))].sort();
  const maxAgeMs = EVIDENCE_MAX_AGE_DAYS * 24 * 3600_000;
  const connectors = registry.map((connector) => {
    const blockers: string[] = [];
    let previousAt = -Infinity;
    for (const phase of ACCEPTANCE_PHASES) {
      const rows = evidence
        .filter((e) => e.connector === connector.key && e.phase === phase)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      const latest = rows[rows.length - 1];
      if (!latest) { blockers.push(`${phase}:missing`); continue; }
      const at = Date.parse(latest.at);
      if (!Number.isFinite(at)) { blockers.push(`${phase}:invalid_timestamp`); continue; }
      if (!latest.ok) { blockers.push(`${phase}:failed`); continue; }
      if (now.getTime() - at > maxAgeMs) { blockers.push(`${phase}:stale`); continue; }
      if (at < previousAt) { blockers.push(`${phase}:out_of_order`); continue; }
      previousAt = at;
    }
    return { key: connector.key, accepted: blockers.length === 0, blockers };
  });
  return {
    accepted: unknownConnectors.length === 0 && connectors.every((c) => c.accepted),
    connectors,
    unknownConnectors,
  };
}
