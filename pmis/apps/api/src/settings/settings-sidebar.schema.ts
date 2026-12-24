import { z } from 'zod';
import { settingsSidebarSchema } from '../platform/ui-prefs';

/** C2-9: PUT /settings/ui-prefs — the whole settings sidebar prefs object is replaced (PUT semantics). */
export const putSettingsSidebarSchema = z
  .object({ settings_sidebar: settingsSidebarSchema })
  .strict();
export type PutSettingsSidebarBody = z.infer<typeof putSettingsSidebarSchema>;
