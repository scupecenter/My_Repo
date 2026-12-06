import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { SettingsTransferService } from './settings-transfer.service';

/** The settings bundle between environments (contract tag `settings`, 0.15.2783). System Admin only; the database decides. */
@Controller()
export class SettingsTransferController {
  constructor(private readonly svc: SettingsTransferService) {}

  @Get('settings/transfer/export')
  async export() {
    return this.svc.export();
  }

  @Post('settings/transfer/preview')
  @HttpCode(200)
  async preview(@Body() body: unknown) {
    return this.svc.preview(body);
  }

  @Post('settings/transfer/import')
  @HttpCode(200)
  async import(@Body() body: unknown) {
    return this.svc.import(body);
  }
}
