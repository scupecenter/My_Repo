import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { Design48DomainService } from './domain.service';

/** ai-design48 domain surface: settings/permissions descriptor plus the operation dispatch. */
@Controller()
export class Design48DomainController {
  constructor(private readonly svc: Design48DomainService) {}

  @Get('ai/design48/domain/surface')
  async surface(@Auth() auth: AuthContext) {
    return this.svc.surface(auth);
  }

  @Post('ai/design48/domain/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.run(auth, body);
  }
}
