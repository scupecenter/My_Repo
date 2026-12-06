import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { MODULES } from '../permissions/catalogue';

type CardKind = 'module' | 'custom_register' | 'ui_feature' | 'module_switch';

interface MarketplaceCard {
  /** Stable identity: `module:<key>`, `register:<module_key>`, `ui:<section>`, `switch:<key>`. */
  key: string;
  kind: CardKind;
  name_en: string;
  name_ar: string | null;
  summary_en: string | null;
  state: 'on' | 'off';
  /** True when grants, not a switch, decide who may use the part (built-in modules and custom registers). */
  gated: boolean;
  /** True when the part has an owning switch. Turning it stays with the owning screen and its existing route. */
  switchable: boolean;
  /** The Settings screen that owns and configures the part. */
  settings_link: string | null;
  /** The caller may change the owning setting (a System Admin or an all-regions delegate of admin.settings edit). */
  can_edit: boolean;
  /** The grants a built-in module offers (the vocabulary of the permission grid); null for the other kinds. */
  actions: string[] | null;
}

/** Optional parts with a real on/off switch in the settings table. The catalogue reads the switch; the owning screen keeps the door. */
const MODULE_SWITCHES: readonly { key: string; setting: string; name_en: string; summary_en: string; link: string }[] = [
  { key: 'weather', setting: 'weather.config', name_en: 'Weather overlay', summary_en: 'A weather forecast per site on the map and the site page.', link: '/admin/settings/screens/weather' },
  { key: 'ocr', setting: 'documents.ocr_enabled', name_en: 'Scanned-document text (OCR)', summary_en: 'Reads the text of scanned documents so search finds them.', link: '/admin/settings/documents/search' },
  { key: 'outbound', setting: 'integrations.outbound_enabled', name_en: 'Outbound integrations', summary_en: 'Sends notices to outside systems (webhooks, Slack or Teams).', link: '/admin/settings/alerts/outbound' },
];

/** Names and one-line purposes of the interface-feature sections; a section the map does not know yet falls back to its key. */
const UI_FEATURES: Record<string, { name_en: string; summary_en: string }> = {
  avatars: { name_en: 'Avatars', summary_en: 'The pictures of people in lists and headers (style, shape, palette).' },
  new_badge: { name_en: 'New badge', summary_en: 'A "New" badge beside a feature that now sits next to the old way, for a number of days after its release.' },
};

const human = (k: string): string => k.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/**
 * FT-32 (contract 0.15.5070, spec `docs/specs/ft32-app-marketplace.md`): the marketplace catalogue. It merges the four sources that already exist -
 * the built-in module list (`permissions/catalogue.ts`), the custom registers (`register_definitions.is_custom`), the interface features (`ui.features`)
 * and the module switches of the settings table - into one list. It stores no state of its own (rule 1 of the spec): every state is read live from the
 * owner. The read needs View on admin.settings, like the System values screen; a card carries `can_edit` so the screen shows what the caller may change
 * read only, never hidden (rule 3 of the spec).
 */
@Injectable()
export class MarketplaceService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** GET /settings/marketplace */
  async get(): Promise<{ cards: MarketplaceCard[]; counts: { total: number; on: number; off: number } }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const canEdit = await this.access.isAdmin('admin.settings', 'edit');
    const cards: MarketplaceCard[] = [];

    // 1. Built-in modules: always installed; the grants decide who may use them, so there is no switch.
    for (const m of MODULES) {
      cards.push({
        key: `module:${m.key}`, kind: 'module', name_en: m.name_en, name_ar: null,
        summary_en: m.screens?.length ? `Screens: ${m.screens.map((s) => s.name_en).join(', ')}.` : null,
        state: 'on', gated: true, switchable: false, settings_link: '/admin/roles', can_edit: false, actions: m.actions,
      });
    }

    // 2. Custom registers: enabled is the live switch, is_active the hidden flag; a hidden or not-yet-enabled register reads off (the Custom registers screen owns both).
    const custom = await this.db.tx.$queryRaw<{ module_key: string; name_en: string; name_ar: string | null; enabled: boolean; is_active: boolean }[]>(Prisma.sql`
      SELECT module_key, name_en, name_ar, enabled, is_active FROM public.register_definitions WHERE is_custom ORDER BY sort_order, register_key`);
    for (const r of custom) {
      cards.push({
        key: `register:${r.module_key}`, kind: 'custom_register', name_en: r.name_en, name_ar: r.name_ar?.trim() || null, summary_en: 'A custom register.',
        state: r.enabled && r.is_active ? 'on' : 'off', gated: true, switchable: true, settings_link: '/admin/settings/registers/custom', can_edit: canEdit, actions: null,
      });
    }

    // 3. Interface features (ui.features): one card per section; a section with an `enabled` flag reads it, every other section is on.
    const ui = (await this.db.tx.$queryRaw<{ j: { sections?: Record<string, Record<string, unknown>> | null } }[]>(Prisma.sql`SELECT ui_features_json() AS j`))[0]?.j;
    for (const [section, value] of Object.entries(ui?.sections ?? {})) {
      const known = UI_FEATURES[section];
      const enabled = value && typeof value.enabled === 'boolean' ? value.enabled : true;
      cards.push({
        key: `ui:${section}`, kind: 'ui_feature', name_en: known?.name_en ?? human(section), name_ar: null, summary_en: known?.summary_en ?? null,
        state: enabled ? 'on' : 'off', gated: false, switchable: true, settings_link: '/admin/settings/screens/interface', can_edit: canEdit, actions: null,
      });
    }

    // 4. Module switches of the settings table (all off by default until an admin turns them on).
    const rows = await this.db.tx.$queryRaw<{ key: string; value: unknown }[]>(Prisma.sql`
      SELECT key, value FROM public.settings WHERE key IN ('weather.config', 'documents.ocr_enabled', 'integrations.outbound_enabled')`);
    const values = new Map(rows.map((r) => [r.key, r.value]));
    for (const s of MODULE_SWITCHES) {
      const v = values.get(s.setting);
      const enabled = typeof v === 'boolean' ? v : v !== null && typeof v === 'object' && typeof (v as { enabled?: unknown }).enabled === 'boolean' ? (v as { enabled: boolean }).enabled : false;
      cards.push({
        key: `switch:${s.key}`, kind: 'module_switch', name_en: s.name_en, name_ar: null, summary_en: s.summary_en,
        state: enabled ? 'on' : 'off', gated: false, switchable: true, settings_link: s.link, can_edit: canEdit, actions: null,
      });
    }

    const on = cards.filter((c) => c.state === 'on').length;
    return { cards, counts: { total: cards.length, on, off: cards.length - on } };
  }
}
