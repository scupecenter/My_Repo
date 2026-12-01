import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { DbService } from "../db/db.service";

export interface SettingDefaultItem {
  key: string;
  default: unknown;
  changed: boolean;
}

/**
 * Which settings differ from what the system shipped with (migration 1624, contract 0.15.1624). Read only: the definer function settings_defaults() reads the audit
 * rows of entity type setting that every save already writes (the value before the first change is the shipped value). Needs `admin.settings` view, the same right
 * as the Settings screens. Nothing is written; no grant, role or permission changes.
 */
@Injectable()
export class SettingsDefaultsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /settings/defaults */
  async get(auth: AuthContext): Promise<{ items: SettingDefaultItem[] }> {
    await this.access.requireModuleView(auth, "admin.settings");
    const r = await this.db.tx.$queryRaw<
      { j: SettingDefaultItem[] }[]
    >`SELECT settings_defaults() AS j`;
    return { items: r[0]!.j };
  }
}
