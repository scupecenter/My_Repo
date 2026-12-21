/**
 * Settings search and "where used" (spec docs/spec/settings-search-where-used.md): for each section of SETTINGS_TABS, the screens, reports and rules that
 * read it, in English and Arabic, with the screen to open when one exists. The search also matches this text, so a person can find a setting by what it does.
 * A test fails when a section has no entry.
 *
 * The registry (migration 9640) is the single source: each key declares its consumers and editor section there,
 * and GET /settings/engine/where-used generates the where-used view from it. `whereUsedFromRegistry` builds the
 * section map from that generated view; the static entries below are the section text seed the generated view
 * overrides per section, so a new key needs a registry row and a screen only, never an edit here.
 *
 * ARCH46-20261221-37: the entry table was one 64 KB module; it now lives in five
 * ordered parts under settingsWhereUsedParts/ and this barrel spreads them in
 * the original order, so WHERE_USED (keys, order, text) is unchanged and every
 * importer keeps this path.
 */
import { WHERE_USED_PART_1 } from './settingsWhereUsedParts/part1';
import { WHERE_USED_PART_2 } from './settingsWhereUsedParts/part2';
import { WHERE_USED_PART_3 } from './settingsWhereUsedParts/part3';
import { WHERE_USED_PART_4 } from './settingsWhereUsedParts/part4';
import { WHERE_USED_PART_5 } from './settingsWhereUsedParts/part5';
import type { WhereUsed } from './settingsWhereUsedParts/types';

export type { WhereUsed };

export const WHERE_USED: Readonly<Record<string, WhereUsed>> = {
  ...WHERE_USED_PART_1,
  ...WHERE_USED_PART_2,
  ...WHERE_USED_PART_3,
  ...WHERE_USED_PART_4,
  ...WHERE_USED_PART_5,
};
