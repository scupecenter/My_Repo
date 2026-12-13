import { Body, Controller, Get, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { EnginesCatalogueService } from './engines-catalogue.service';

/** Package I (catalogue door; the /engines search/scoring door is the separate engine-package carrier — one class/file per door, no duplicate EnginesController): GET /engines/catalogue (permission-filtered relations catalogue + engine vocabularies), POST /engines/graph/validate (the one dependency graph engine). */
@Controller('engines')
export class EnginesCatalogueController {
  constructor(private readonly svc: EnginesCatalogueService) {}

  @Get('catalogue')
  catalogue(@Auth() _auth: AuthContext) {
    void _auth;
    return this.svc.catalogue();
  }

  @Post('graph/validate')
  validateGraph(@Auth() _auth: AuthContext, @Body() body: unknown) {
    void _auth;
    return this.svc.validateGraph(body);
  }
}
