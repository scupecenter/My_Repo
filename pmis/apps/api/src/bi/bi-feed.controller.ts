import { Controller, Get, Header, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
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

  @Get('datasets/:key')
  rows(@Auth() auth: AuthContext, @Param('key') key: string, @Query() query: unknown) {
    return this.svc.rows(auth, key, query);
  }

  /** OData v4 read-only (see auth/token-routes.ts: the same /bi prefix and the same reports:bi_read scope; nothing new is opened). */
  @Get('odata')
  odataService(@Auth() auth: AuthContext, @Req() req: Request) {
    return this.svc.odataService(auth, odataBase(req));
  }

  @Get('odata/$metadata')
  @Header('Content-Type', 'application/xml; charset=utf-8')
  odataMetadata(@Auth() auth: AuthContext) {
    return this.svc.odataMetadata(auth);
  }

  @Get('odata/:key')
  odataSet(@Auth() auth: AuthContext, @Param('key') key: string, @Query() query: Record<string, unknown>, @Req() req: Request) {
    return this.svc.odataSet(auth, key, query, odataBase(req));
  }
}

/** The path of the OData root as the client called it (behind a prefix or proxy it stays what the client sent), without query or trailing parts. */
function odataBase(req: Request): string {
  const path = req.originalUrl.split('?')[0] ?? '';
  const at = path.indexOf('/bi/odata');
  return at < 0 ? '/bi/odata' : path.slice(0, at + '/bi/odata'.length);
}
