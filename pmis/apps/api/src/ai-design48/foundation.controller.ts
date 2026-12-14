import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { Design48FoundationService } from './foundation.service';

/** ai-design48 foundation surface: settings/permissions descriptor plus the operation dispatch. */
@Controller()
export class Design48FoundationController {
  constructor(private readonly svc: Design48FoundationService) {}

  @Get('ai/design48/foundation/surface')
  async surface(@Auth() auth: AuthContext) {
    return this.svc.surface(auth);
  }

  @Post('ai/design48/foundation/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.run(auth, body);
  }
}
