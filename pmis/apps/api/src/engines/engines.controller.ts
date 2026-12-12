import { Body, Controller, Get, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { EnginesService } from './engines.service';

/** Package I: GET /engines/catalogue (permission-filtered relations catalogue + engine vocabularies), POST /engines/graph/validate (the one dependency graph engine). */
@Controller('engines')
export class EnginesController {
  constructor(private readonly svc: EnginesService) {}

  @Get('catalogue')
  catalogue(@Auth() _auth: AuthContext) {
    void _auth;
    return this.svc.catalogue();
  }

  @Post('graph/validate')
  validateGraph(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.svc.validateGraph(body);
  }
}
