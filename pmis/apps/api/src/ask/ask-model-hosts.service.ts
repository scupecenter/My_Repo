import { Injectable } from '@nestjs/common';
import { setAskModelHostsFromSettings } from '../common/host-allowlist';
import { DbDoorService } from '../platform/db-door';
import { RefreshingSettingService } from '../platform/refreshing-setting.service';

/**
 * SET-18 consumer for security.ask_model_host_allowlist (202612310702): keeps
 * the in-code Ask model host allowlist fresh from the stored setting
 * (refresh on init and every 30 seconds, last values kept on failure).
 * The registry save door requires a reason and step-up; metadata
 * addresses are refused by the setter even when listed.
 */
@Injectable()
export class AskModelHostsService extends RefreshingSettingService {
  constructor(private readonly door: DbDoorService) {
    super(door.database(), 'AskModelHosts');
  }

  async refresh(): Promise<void> {
    try {
      const rows = await this.door.queryRows<{ value: unknown }[]>`
        SELECT value FROM settings WHERE key = 'security.ask_model_host_allowlist'`;
      const v = rows[0]?.value;
      setAskModelHostsFromSettings(Array.isArray(v) ? v.map(String) : []);
    } catch (e) {
      this.warnKeep(e, 'the Ask model host allowlist');
    }
  }
}
