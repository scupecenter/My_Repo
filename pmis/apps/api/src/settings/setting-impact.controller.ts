import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SettingImpactService } from './setting-impact.service';

/** Contract 0.15.941 (SL-7): what a proposed value of a setting would change. A read; nothing is saved. */
@Controller()
export class SettingImpactController {
  constructor(private readonly svc: SettingImpactService) {}

  @Post('settings/impact-preview')
  @HttpCode(200)
  preview(@Auth() auth: AuthContext, @Body() body: unknown): Promise<unknown> {
    return this.svc.preview(auth, body);
  }
}
