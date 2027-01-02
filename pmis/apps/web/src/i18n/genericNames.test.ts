import { describe, expect, it } from 'vitest';
import en from './en.json';
import ar from './ar.json';

/** AH-32: no third-party platform or product name in a UI label (EN and AR). Names are generic: "company sign-in", "spreadsheet", "team chat". */
const NAMES = /microsoft|office ?365|\bm365\b|\bexcel\b|outlook|whatsapp|telegram|slack|\bgoogle\b|\bapple\b|dropbox|onedrive|sharepoint|\bjira\b|\bnotion\b|trello|airtable|power ?bi|docusign|salesforce|gmail|github|مايكروسوفت|إكسل|اكسل|واتساب|تيليغرام|سلاك|أوتلوك|جوجل|غوغل/i;
/** Key-scoped allowlist: functional how-to and provider labels for external tools (BI feed guides, chat webhook hint, mail provider), not our product naming. Each entry is dictionary.path. */
const ALLOW = new Set([
  'outbound.kind_chat',
  'outbound.chat_url',
  'bifeed.note',
  'bifeed.guide_powerbi_t',
  'bifeed.guide_powerbi',
  'bifeed.guide_excel_t',
  'bifeed.guide_excel',
  'mailbox.provider_graph',
  // Connect Mobile (9732): provider labels for the external channels; the external systems keep their own names, these are not our product naming.
  'cmset.f.connect.whatsappEnabled',
  'cmset.f.notifications.googleServices.configured', 'cmset.f.notifications.googleServices.projectId',
  'cmset.f.notifications.googleServices.packageName', 'cmset.f.notifications.googleServices.uploadedAt',
  'cmset.pushkeys.google_file', 'cmset.pushkeys.google_note', 'cmset.pushkeys.google_paste',
  'cmset.pushkeys.google_title', 'cmset.pushkeys.apns_note', 'cmset.pushkeys.fcm_note',
  'cmset.f.connect.telegramEnabled',
  // Notification matrix (9623): channel labels for the external systems; they keep their own names.
  'np.ch_whatsapp',
  'np.ch_telegram',
  'np.ch_chat',
  'np.matrix_channels_note',
  'np.matrix_chat_note',
  // N-063 channels (4038/9651/9652): provider labels and functional how-to for the external
  // messenger channels; the external systems keep their own names, not our product naming.
  'outbound.whatsapp_template_note',
  'npp.note',
  'sms.provider_twilio',
  'sms.provider_vonage',
  // Google Maps settings option (9635) + GIS layer (12308): the external provider keeps its own name in its settings labels; not our product naming.
  'maps.tile_source_google', 'maps.tile_source_note', 'maps.tile_google_note', 'maps.google_title', 'maps.google_note',
  'maps.google_enabled', 'maps.google_key', 'maps.google_key_bad', 'maps.google_needs_key', 'maps.google_layer',
  'maps.geocoding_provider_google', 'maps.geocoding_test_note', 'maps.geocoding_none',
  'gis.provider_google', 'gis.provider_note',
  // External tracker sync (9625, #4303): provider labels for the external tracker; it keeps its own name, not our product naming.
  'extint.jira_auth_email', 'extint.jira_webhook_enabled', 'extint.jira_webhook_url',
  'extint.jira_webhook_registrations', 'extint.jira_webhook_hint', 'extint.jira_webhook_register',
  'extint.api_token', 'extint.webhook_secret',
  // SharePoint/OneDrive files (99966): provider labels for the external file stores; they keep their own names.
  'extint.kind_sharepoint', 'extint.desc_sharepoint', 'extint.kind_onedrive', 'extint.desc_onedrive', 'extint.cloud', 'extint.connect_oauth', 'extint.oauth_no_code',
  // Chat channels (9621): provider labels for the external chat services; they keep their own names, not our product naming.
  'outbound.kind_slack', 'outbound.kind_teams', 'outbound.format_slack', 'outbound.format_teams',
  // Support Centre (9704): the company contact channel label; the external
  // messenger keeps its own name, this is not our product naming.
  'supportcentre.whatsapp', 'supportcentre.set_company_whatsapp',
  // Calendar (9993): provider labels for the external calendars; they keep their own names.
  'calSync.title', 'calSync.note', 'calSync.me_note', 'calSync.p_google', 'calSync.p_outlook',
  'extint.outlook_user_id', 'extint.google_service_account_key', 'extint.outlook_client_secret',
  'extint.per_user_enabled', 'extint.google_client_id', 'extint.outlook_client_id',
  'extint.google_oauth_client_secret', 'extint.outlook_oauth_client_secret',
  'extint.provider_google', 'extint.provider_outlook',
]);
const walk = (o: unknown, path: string, out: string[]) => {
  if (typeof o === 'string') { if (NAMES.test(o) && !ALLOW.has(path.replace(/^(en|ar)\./, ''))) out.push(`${path}: ${o.slice(0, 80)}`); }
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`, out);
};
describe('generic names in the UI text', () => {
  for (const [name, dict] of [['en', en], ['ar', ar]] as const) {
    it(`${name}: no platform or product names`, () => {
      const hits: string[] = [];
      walk(dict, name, hits);
      expect(hits).toEqual([]);
    });
  }
});
