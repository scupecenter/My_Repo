import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { GridPowerOrderWarningsService } from './grid-power-order-warnings.service';

/** The order warnings of the Grid power register (contract tag `settings`, 0.12.11, Q151). */
@Controller('settings')
export class GridPowerOrderWarningsController {
  constructor(private readonly svc: GridPowerOrderWarningsService) {}

  @Get('grid-power-order-warnings')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('grid-power-order-warnings')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
