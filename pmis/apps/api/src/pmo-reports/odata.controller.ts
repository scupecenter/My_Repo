import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { BiFeedService } from '../bi/bi-feed.service';

/**
 * The OData v4 endpoint of the BI feed (contract 0.15.9649, migration 9649): the service document, the $metadata document
 * and one entity set, over the same source and gate as the paged JSON feed. A token with the scope reports:bi_read reaches
 * only /bi (see auth/token-routes.ts). The $metadata route is declared before the key route, so it is not swallowed by it.
 */
@Controller('bi')
export class ODataController {
  constructor(private readonly svc: BiFeedService) {}

  @Get('odata')
  document(@Auth() auth: AuthContext) {
    return this.svc.odataDocument(auth);
  }

  @Get('odata/$metadata')
  @Header('Content-Type', 'application/xml')
  metadata(@Auth() auth: AuthContext) {
    return this.svc.odataMetadata(auth);
  }

  @Get('odata/:key')
  rows(@Auth() auth: AuthContext, @Param('key') key: string, @Query() query: unknown) {
    return this.svc.odataRows(auth, key, query);
  }
}
