import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { ProblemException } from '../common/problem';
import { envSettingsList, type EnvSettingView } from './env-settings';

/**
 * Settings deep review item 13 (contract 0.15.3271): a System Admin sees every environment setting of the server in Settings > Data > Health: the name, the group,
 * whether it is required and only whether it is set, never the value. Read only; nothing is stored, changed or sent.
 */
@Injectable()
export class EnvSettingsService {
  constructor(private readonly access: AccessService) {}

  async list(): Promise<{ items: EnvSettingView[] }> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin reads the environment settings.' });
    }
    return { items: envSettingsList() };
  }
}
