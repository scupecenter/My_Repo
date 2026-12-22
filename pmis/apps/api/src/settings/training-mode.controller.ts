import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { TrainingModeDto, TrainingModeService } from '../ops/training-mode.service';

/** Contract `settings` (migration 0829): GET and PUT /settings/training-mode, the training mode banner. */
@Controller('settings/training-mode')
export class TrainingModeController {
  constructor(private readonly svc: TrainingModeService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<TrainingModeDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<TrainingModeDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
