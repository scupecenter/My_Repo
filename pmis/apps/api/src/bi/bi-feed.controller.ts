import { Controller, Get, Param, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { BiFeedService } from './bi-feed.service';

/** The BI feed (migration 1701): GET only. A token with the scope reports:bi_read reaches only /bi (see auth/token-routes.ts). */
@Controller('bi')
export class BiFeedController {
  constructor(private readonly svc: BiFeedService) {}

  @Get('datasets')
  datasets(@Auth() auth: AuthContext) {
    return this.svc.datasets(auth);
  }

  @Get('dictionary')
  dictionary(@Auth() auth: AuthContext) {
    return this.svc.dictionary(auth);
  }

  @Get('datasets/:key')
  rows(@Auth() auth: AuthContext, @Param('key') key: string, @Query() query: unknown) {
    return this.svc.rows(auth, key, query);
  }
}
