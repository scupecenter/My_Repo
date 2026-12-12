import { Body, Controller, Get, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SettingsTransferService } from './settings-transfer.service';

/** C1-11 (migration 10302): the full settings export/import (E3). */
@Controller('settings/transfer')
export class SettingsTransferController {
  constructor(private readonly transfer: SettingsTransferService) {}

  /** The whole settings store as one versioned JSON file, secrets redacted. */
  @Get('export')
  async exportTransfer(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const file = await this.transfer.exportTransfer(auth);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="settings-transfer-v1-${file.exported_at.slice(0, 10)}.json"`);
    return file;
  }

  /** The dry-run of an import file: what would change and what is refused, before anything is written. */
  @Post('import/validate')
  validateImport(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.transfer.validateImport(auth, body);
  }

  /** Applies exactly what was validated, after the countdown. System Admin only. */
  @Post('import/apply')
  applyImport(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.transfer.applyImport(auth, body);
  }

  @Get('log')
  log(@Auth() auth: AuthContext) {
    return this.transfer.log(auth);
  }
}
