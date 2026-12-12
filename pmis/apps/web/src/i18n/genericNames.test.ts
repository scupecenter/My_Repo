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
  // Connect Mobile (9732): provider labels for the external channels and the official store release settings; the external systems keep their own names, these are not our product naming.
  'cmset.f.connect.whatsappEnabled',
  'cmset.f.connect.telegramEnabled',
  'cmset.f.release.android.playTrack',
  'cmset.f.release.android.playListingEnabled',
  'cmset.f.release.ios.signingEnabled',
  'cmset.f.release.ios.teamId',
  'cmset.f.release.ios.testFlightEnabled',
  'cmset.f.release.ios.appStoreListingEnabled',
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
